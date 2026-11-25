import type {
  CollectionInfo,
  DeclaredCollection,
  InputField,
  InputValue,
  RecordAuthor,
  RecordFields,
  RecordHistoryEntry,
  RecordLogLine,
  RecordProblem,
  RecordRow,
  SafetyChange,
  SafetyState,
} from '@dashagent/types';
import type { DemoContext, Handler } from './backend';

/**
 * Development only: record collections and safety settings (M5b), in memory.
 * - Demo: SEO studio has Backlinks (a status per row), Topics and Rankings (three days of positions), each row with
 *   its history, some written by its runs. Weekly newsletter and SEO studio have safety changes waiting.
 * - Worst case: 5,000 backlinks with long URLs and empty fields, an empty collection, a collection with 12 fields, bad
 *   log lines, and twelve safety changes with long values.
 * Rows are the fold of an append-only log, as in the orchestrator, so the history and the rows always agree.
 */

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;

function field(id: string, type: InputField['type'], title: string, extra: Partial<InputField> = {}): InputField {
  return { id, type, title, description: null, required: false, default: null, options: [], ...extra };
}

const backlinkStatus = ['found', 'pitched', 'replied', 'live', 'lost'];

export const seoCollections: DeclaredCollection[] = [
  {
    name: 'backlinks',
    title: 'Backlinks',
    description: 'Pages that might link to a post, and where each pitch stands.',
    key: 'url',
    fields: [
      field('url', 'text', 'Page', { required: true }),
      field('status', 'choice', 'Status', { default: 'found', options: backlinkStatus }),
      field('rating', 'number', 'Rating'),
      field('notes', 'longText', 'Notes'),
    ],
  },
  {
    name: 'topics',
    title: 'Topics',
    description: 'Post ideas, from idea to published.',
    key: null,
    fields: [
      field('title', 'text', 'Title', { required: true }),
      field('status', 'choice', 'Status', { default: 'idea', options: ['idea', 'writing', 'published'] }),
      field('keyword', 'text', 'Keyword'),
      field('post', 'text', 'Post'),
    ],
  },
  {
    name: 'rankings',
    title: 'Rankings',
    description: 'Where each keyword ranks, checked daily.',
    key: 'keyword',
    fields: [
      field('keyword', 'text', 'Keyword', { required: true }),
      field('position', 'number', 'Position'),
      field('url', 'text', 'Page'),
      field('day', 'number', 'Day'),
    ],
  },
];

export const worstSeoCollections: DeclaredCollection[] = [
  { ...seoCollections[0]!, title: 'Backlinks in every market, including the partner portals and the archived newsletter pages' },
  { name: 'posts', title: 'Posts', description: null, key: 'slug', fields: [field('slug', 'text', 'Slug', { required: true }), field('title', 'text', 'Title')] },
  {
    name: 'audit',
    title: 'Audit',
    description: null,
    key: null,
    fields: Array.from({ length: 12 }, (_, i) =>
      field(`c${i}`, i % 4 === 1 ? 'number' : i % 4 === 2 ? 'toggle' : i % 4 === 3 ? 'choice' : 'text', i === 0 ? 'Übersichtsseite der Wettbewerber mit Ankertext' : `Column ${i + 1}`, {
        options: ['ok', 'broken', 'moved'],
      }),
    ),
  },
  { name: 'r', title: 'R', description: null, key: 'k', fields: [field('k', 'text', 'K', { required: true })] },
];

interface Store {
  collection: DeclaredCollection;
  /** Oldest first. */
  lines: RecordLogLine[];
  problems: RecordProblem[];
  /** The fold, cached until the log changes. */
  folded: Map<string, RecordRow> | null;
}

const by = (kind: RecordAuthor['kind'], runId: string | null = null, stepId: string | null = null): RecordAuthor => ({ kind, runId, stepId });
const line = (at: number, id: string, fields: RecordFields, author: RecordAuthor, op: RecordLogLine['op'] = 'upsert'): RecordLogLine => ({
  v: 1,
  at,
  op,
  id,
  ...(op === 'upsert' ? { fields } : {}),
  by: author,
});

export function recordsDemo(context: DemoContext, _previous: Record<string, Handler>): Record<string, Handler> {
  const { emit, sleep, fixture } = context;
  const now = Date.now();
  const stores = new Map<string, Map<string, Store>>(fixture === 'demo' ? demoStores(now) : fixture === 'worst' ? worstStores(now) : []);
  const safety = new Map<string, SafetyState>(fixture === 'demo' ? demoSafety(now) : fixture === 'worst' ? worstSafety(now) : []);
  let made = 0;

  const storeOf = (pipelineId: string, collection: string): Store => {
    const store = stores.get(pipelineId)?.get(collection);
    if (!store) throw new Error(`This pipeline has no collection named “${collection}”. Declare it under collections: in pipeline.yaml.`);
    return store;
  };
  const rowsOf = (store: Store): Map<string, RecordRow> => (store.folded ??= fold(store.lines));
  const changed = (pipelineId: string, store: Store) => {
    store.folded = null;
    emit({ name: 'records.changed', payload: { pipelineId, collection: store.collection.name } });
  };
  const infoOf = (store: Store): CollectionInfo => {
    const rows = rowsOf(store);
    return {
      name: store.collection.name,
      title: store.collection.title,
      key: store.collection.key,
      fields: store.collection.fields,
      count: rows.size,
      updatedAt: store.lines.at(-1)?.at ?? null,
    };
  };

  return {
    'records.collections': async ({ pipelineId }: { pipelineId: string }) => {
      await sleep(fixture === 'worst' ? 500 : 150);
      return [...(stores.get(pipelineId)?.values() ?? [])].map(infoOf);
    },
    'records.list': async (params: { pipelineId: string; collection: string; where?: Record<string, InputValue | null>; limit?: number; cursor?: string }) => {
      await sleep(fixture === 'worst' ? 450 : 180);
      const store = storeOf(params.pipelineId, params.collection);
      const where = Object.entries(params.where ?? {});
      const all = [...rowsOf(store).values()]
        .filter((row) => where.every(([key, value]) => (row.fields[key] ?? null) === value))
        .sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
      const start = params.cursor ? all.findIndex((row) => row.id === params.cursor) + 1 : 0;
      const limit = params.limit ?? 50;
      const rows = all.slice(start, start + limit);
      return { rows: structuredClone(rows), next: start + limit < all.length ? (rows.at(-1)?.id ?? null) : null, total: all.length };
    },
    'records.get': async ({ pipelineId, collection, id }: { pipelineId: string; collection: string; id: string }) => {
      await sleep(120);
      const row = rowsOf(storeOf(pipelineId, collection)).get(id);
      if (!row) throw new Error(`There’s no row “${id}” in ${collection}. It may have been deleted.`);
      return structuredClone(row);
    },
    'records.upsert': async ({ pipelineId, collection, id, fields }: { pipelineId: string; collection: string; id?: string; fields: RecordFields }) => {
      await sleep(200);
      const store = storeOf(pipelineId, collection);
      const key = store.collection.key;
      const rowId = id ?? (key ? fields[key] : null) ?? `row-${String(++made).padStart(4, '0')}`;
      if (typeof rowId !== 'string' || rowId === '') throw new Error(`Rows in ${store.collection.title} are named by ${key}: fill it in.`);
      store.lines.push(line(Date.now(), rowId, fields, by('user')));
      changed(pipelineId, store);
      return structuredClone(rowsOf(store).get(rowId)!);
    },
    'records.delete': async ({ pipelineId, collection, id }: { pipelineId: string; collection: string; id: string }) => {
      await sleep(200);
      const store = storeOf(pipelineId, collection);
      if (!rowsOf(store).has(id)) throw new Error(`There’s no row “${id}” in ${collection}.`);
      store.lines.push(line(Date.now(), id, {}, by('user'), 'delete'));
      changed(pipelineId, store);
      return {};
    },
    'records.history': async (params: { pipelineId: string; collection: string; id?: string; field?: string; since?: number; limit?: number }) => {
      await sleep(fixture === 'worst' ? 400 : 160);
      const store = storeOf(params.pipelineId, params.collection);
      const entries = historyOf(store.lines, params.id)
        .filter((entry) => (params.since === undefined || entry.at >= params.since) && (!params.field || entry.changes.some((c) => c.field === params.field)))
        .slice(-(params.limit ?? 500));
      return structuredClone(entries);
    },
    'records.problems': async ({ pipelineId, collection }: { pipelineId: string; collection: string }) => {
      await sleep(120);
      return structuredClone(storeOf(pipelineId, collection).problems);
    },

    'pipelines.safety': async ({ pipelineId }: { pipelineId: string }) => {
      await sleep(fixture === 'worst' ? 400 : 120);
      return structuredClone(safety.get(pipelineId) ?? { pipelineId, pinnedAt: now - 30 * day, changes: [] });
    },
    'pipelines.confirmSafety': async ({ pipelineId }: { pipelineId: string }) => {
      await sleep(fixture === 'worst' ? 900 : 350);
      if (fixture === 'worst' && pipelineId === 'wrst0006' && (safety.get(pipelineId)?.changes.length ?? 0) > 10) {
        safety.set(pipelineId, { ...safety.get(pipelineId)!, changes: safety.get(pipelineId)!.changes.slice(0, 10) });
        throw new Error('pipeline.yaml changed again while you were reading this. Check the new list, then confirm again.');
      }
      const state: SafetyState = { pipelineId, pinnedAt: Date.now(), changes: [] };
      safety.set(pipelineId, state);
      return structuredClone(state);
    },
  };
}

/** The current rows: every log line in order, upserts merging, deletes removing. */
function fold(lines: RecordLogLine[]): Map<string, RecordRow> {
  const rows = new Map<string, RecordRow>();
  for (const entry of lines) {
    if (entry.op === 'delete') {
      rows.delete(entry.id);
      continue;
    }
    const before = rows.get(entry.id);
    rows.set(entry.id, {
      id: entry.id,
      fields: { ...before?.fields, ...entry.fields },
      createdAt: before?.createdAt ?? entry.at,
      updatedAt: entry.at,
      by: entry.by,
    });
  }
  return rows;
}

/** Each change with what every field was and became, oldest first. */
function historyOf(lines: RecordLogLine[], id: string | undefined): RecordHistoryEntry[] {
  const current = new Map<string, RecordFields>();
  const out: RecordHistoryEntry[] = [];
  for (const entry of lines) {
    const before = current.get(entry.id);
    if (entry.op === 'delete') {
      current.delete(entry.id);
      if (!id || entry.id === id) {
        out.push({ at: entry.at, id: entry.id, op: 'delete', changes: Object.entries(before ?? {}).map(([name, from]) => ({ field: name, from, to: null })), by: entry.by });
      }
      continue;
    }
    const fields = entry.fields ?? {};
    current.set(entry.id, { ...before, ...fields });
    if (id && entry.id !== id) continue;
    const changes = Object.entries(fields)
      .filter(([name, to]) => (before?.[name] ?? null) !== to)
      .map(([name, to]) => ({ field: name, from: before?.[name] ?? null, to }));
    out.push({ at: entry.at, id: entry.id, op: before ? 'update' : 'create', changes, by: entry.by });
  }
  return out;
}

function store(collection: DeclaredCollection, lines: RecordLogLine[], problems: RecordProblem[] = []): Store {
  return { collection, lines: lines.sort((a, b) => a.at - b.at), problems, folded: null };
}

// ---- Demo: SEO studio ----

const seoRun = (number: number) => `seos${String(number).padStart(4, '0')}`;

function demoStores(now: number): Array<[string, Map<string, Store>]> {
  const [backlinkSpec, topicSpec, rankingSpec] = seoCollections as [DeclaredCollection, DeclaredCollection, DeclaredCollection];
  const sites = [
    'www.teaforum.example/threads/cold-brew-ratios',
    'matcha-journal.example/guides',
    'leafandkettle.example/blog/brewing-temperatures',
    'thebrewreview.example/best-tea-blogs-2026',
    'www.coffeeandtea.example/resources',
    'slowmornings.example/links',
    'oolong-house.example/reading',
    'teatimes.example/news/weekly-roundup',
    'greenleaf.example/partners',
    'kettlecraft.example/blog',
    'www.homebarista.example/forum/tea-corner',
    'steepedstories.example',
    'thecuppingroom.example/guides/beginners',
    'herbal-notes.example/resources/tea',
    'dailybrew.example/links/tea',
    'teaware-guide.example/learn',
    'www.foodcrafts.example/drinks/tea',
    'tealibrary.example/sources',
  ];
  const backlinks: RecordLogLine[] = [];
  sites.forEach((site, i) => {
    const url = `https://${site}`;
    const created = now - (6 + i * 0.7) * day;
    const author = i < 5 ? by('step', seoRun(4), 'turn-2-outreach') : i % 3 === 0 ? by('dashboard') : by('user');
    backlinks.push(line(created, url, { url, status: 'found', rating: 30 + ((i * 17) % 60), ...(i % 4 === 0 ? { notes: 'Links out to brewing guides; the editor answers within a week.' } : {}) }, author));
    if (i === 0) {
      backlinks.push(line(now - 8 * minute, url, { status: 'pitched', notes: 'Pitched “Cold brew ratios” to the forum’s editor.' }, by('step', seoRun(8), 'send')));
      return;
    }
    if (i % 3 === 1) backlinks.push(line(created + 2 * day, url, { status: 'pitched' }, by('step', seoRun(3), 'turn-5-outreach')));
    if (i % 6 === 1) backlinks.push(line(created + 3 * day, url, { status: 'replied' }, by('user')));
    if (i % 12 === 1) backlinks.push(line(created + 4 * day, url, { status: 'live', rating: 71 }, by('dashboard')));
    if (i === 10) backlinks.push(line(created + 3 * day, url, { status: 'lost', notes: null }, by('chat')));
  });

  const topicTitles = [
    ['Cold brew for beginners', 'writing', 'cold brew'],
    ['Cold brew ratios', 'published', 'cold brew ratio'],
    ['Matcha at home', 'published', 'matcha at home'],
    ['Oolong, explained', 'published', 'oolong tea'],
    ['Green tea basics', 'published', 'green tea'],
    ['Iced tea without sugar', 'idea', 'iced tea'],
    ['How long to steep black tea', 'idea', 'steep black tea'],
    ['Tea for focus', 'idea', null],
  ] as const;
  const topics: RecordLogLine[] = topicTitles.flatMap(([title, status, keyword], i) => {
    const id = `tpc-${String(i + 1).padStart(4, '0')}`;
    const created = now - (20 - i * 2) * day;
    const first = line(created, id, { title, status: 'idea', ...(keyword ? { keyword } : {}) }, by('step', seoRun(3), 'turn-1-topic-finder'));
    if (status === 'idea') return [first];
    const writing = line(created + day, id, { status: 'writing' }, by('orchestrator', seoRun(i === 0 ? 9 : 5)));
    if (status === 'writing') return [first, writing];
    return [first, writing, line(created + 2 * day, id, { status: 'published', post: `posts/${title.toLowerCase().replace(/[^a-z]+/g, '-').replace(/-$/, '')}.md` }, by('step', seoRun(5), 'publisher'))];
  });

  const keywords = [
    ['cold brew ratio', [14, 11, 8]],
    ['how to make cold brew', [22, 22, 19]],
    ['matcha at home', [9, 7, 7]],
    ['oolong tea', [31, 28, 33]],
    ['green tea basics', [5, 5, 4]],
    ['tea for beginners', [48, 41, 36]],
  ] as const;
  const rankings: RecordLogLine[] = keywords.flatMap(([keyword, positions], i) =>
    positions.map((position, d) =>
      line(now - (3 - d) * day + i * minute, keyword, { keyword, position, day: d + 1, ...(d === 0 ? { url: `https://blog.example/${keyword.replace(/ /g, '-')}` } : {}) }, d === 0 ? by('user') : d === 1 ? by('script', seoRun(6), 'script') : by('script', seoRun(7), 'rank-check')),
    ),
  );

  return [
    [
      'seostdo1',
      new Map([
        ['backlinks', store(backlinkSpec, backlinks)],
        ['topics', store(topicSpec, topics)],
        ['rankings', store(rankingSpec, rankings, [{ file: 'data/rankings/run-7-seos0007.jsonl', line: 4, message: 'position must be a number, not “n/a”. The line was skipped.' }])],
      ]),
    ],
  ];
}

function demoSafety(now: number): Array<[string, SafetyState]> {
  const changes = (pipelineId: string, list: SafetyChange[]): [string, SafetyState] => [pipelineId, { pipelineId, pinnedAt: now - 3 * day, changes: list }];
  return [
    changes('nwslttr1', [{ what: 'Gate on the step “Publish the note”', before: 'Publishes: “Publish the issue to 1,240 subscribers”', after: null }]),
    changes('seostdo1', [
      { what: 'Gate on the script publish', before: 'Publishes: “Publish to the blog”', after: 'Needs your approval: “Publish to the blog”' },
      { what: 'Key headers to api.blog-sink.example', before: null, after: 'Allowed for SINK_TOKEN' },
    ]),
  ];
}

// ---- Worst case ----

function worstStores(now: number): Array<[string, Map<string, Store>]> {
  const [backlinkSpec, postSpec, auditSpec, tinySpec] = worstSeoCollections as [DeclaredCollection, DeclaredCollection, DeclaredCollection, DeclaredCollection];
  const longUrl = (i: number) =>
    i % 9 === 0
      ? `https://www.fitzgerald-montgomery-logistics-und-praezisionstechnik.example/de-at/ratgeber/kaltgetraenke/cold-brew-im-buero-ohne-maschine-so-gelingt-es-jedem-team-${i}?utm_source=partner&utm_medium=referral`
      : i % 9 === 1
        ? `https://a.example/${i}`
        : i % 9 === 2
          ? `https://例え.テスト/お茶/${i}`
          : `https://site-${i}.example/blog/${'tea-'.repeat((i % 5) + 1)}${i}`;
  const backlinks: RecordLogLine[] = [];
  for (let i = 0; i < 5000; i++) {
    const url = longUrl(i);
    const at = now - (i * 37 + 11) * minute;
    backlinks.push(
      line(
        at,
        url,
        {
          url,
          ...(i % 4 === 3 ? {} : { status: backlinkStatus[i % 5]! }),
          ...(i % 3 === 2 ? {} : { rating: i % 7 === 0 ? 1_284_331 : (i * 13) % 101 }),
          ...(i % 10 === 0
            ? { notes: 'Die Redaktion antwortet nur auf Deutsch.\n\nThe contact moved to a new team twice this year; check LinkedIn before pitching, and never send attachments.' }
            : {}),
        },
        i % 2 ? by('step', 'wseo0061', 'turn-7-outreach') : by('script', 'wseo0060', 'script'),
      ),
    );
    if (i < 40) {
      const notes =
        'Spoke to Bartholomew Fitzgerald (bartholomew.fitzgerald@northwind-industries-holdings.example.com) on 12 November: they’ll link from the cold drinks guide once our German version is live, but only to /de-at/, never to the English page, and only if the anchor text is “Kaltgetränke im Büro”. Follow up after the translation ships; don’t pitch them anything else this quarter.';
      backlinks.push(line(at + 5 * minute, url, { status: backlinkStatus[(i + 1) % 5]!, notes: i % 2 ? null : notes }, by('chat')));
    }
  }
  const auditFields = auditSpec.fields;
  const audit: RecordLogLine[] = Array.from({ length: 30 }, (_, i) =>
    line(
      now - i * hour,
      `aud-${i}`,
      Object.fromEntries(
        auditFields
          .filter((_, j) => (i + j) % 3 !== 0)
          .map((f, j) => [f.id, f.type === 'number' ? i * j * 1000.5 : f.type === 'toggle' ? i % 2 === 0 : f.type === 'choice' ? 'broken' : j === 0 ? `Übersicht ${i}: ${'sehr-lange-ankertexte-'.repeat(3)}` : 'J']),
      ),
      by('orchestrator', 'wseo0061'),
    ),
  );
  return [
    [
      'wrst0006',
      new Map([
        [
          'backlinks',
          store(
            backlinkSpec,
            backlinks,
            Array.from({ length: 3 }, (_, i) => ({
              file: `data/backlinks/run-61-wseo0061-very-long-file-name-without-any-spaces-${i}.jsonl`,
              line: i === 2 ? null : 1000 + i,
              message: 'rating must be a number, not “sehr gut”. The line was skipped; fix it in the file, or let the next run write the row again.',
            })),
          ),
        ],
        ['posts', store(postSpec, [])],
        ['audit', store(auditSpec, audit)],
        ['r', store(tinySpec, [line(now - day, 'J', { k: 'J' }, by('user'))])],
      ]),
    ],
  ];
}

function worstSafety(now: number): Array<[string, SafetyState]> {
  const long = (i: number): SafetyChange => ({
    what:
      i % 4 === 0
        ? `Key headers to api.fitzgerald-montgomery-logistics-und-praezisionstechnik-partner-portal-${i}.example`
        : i % 4 === 1
          ? 'Gate on the subagent competitor-backlink-gap-analyst-for-dach-and-nordic-markets'
          : i % 4 === 2
            ? 'Reserved MCP server blog'
            : `Gate on the script scripts/publish-every-localized-post-${i}.mjs`,
    before: i % 3 === 0 ? null : 'Publishes: “Publish 41 localized posts to the blog, the newsletter archive and the partner portal, including the German, French and Japanese versions”',
    after: i % 3 === 1 ? null : i % 2 ? 'Allowed for SINK_TOKEN, PARTNER_PORTAL_API_KEY and NEWSLETTER_ARCHIVE_TOKEN' : 'J',
  });
  return [
    ['wrst0006', { pipelineId: 'wrst0006', pinnedAt: now - 90 * day, changes: Array.from({ length: 12 }, (_, i) => long(i)) }],
    ['wrst0004', { pipelineId: 'wrst0004', pinnedAt: null, changes: Array.from({ length: 5 }, (_, i) => long(i + 1)) }],
  ];
}
