import type {
  GateSpec, AgentEvent, CollectionInfo, InputField, InputValue, RecordAuthor, RecordFields, RecordHistoryEntry, RecordRow, RunMessage, WorkflowInfo } from '@dashagent/types';

/**
 * The harness's record collections, workflows and subagents (M5b), shaped like the SEO example
 * (`packages/suite/examples/seo`): demo data, the worst case for break-ui, and an empty set.
 */

export interface CollectionStore {
  info: Omit<CollectionInfo, 'count' | 'updatedAt'>;
  rows: RecordRow[];
  history: RecordHistoryEntry[];
}

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;
const NOW = Date.now();

const field = (id: string, type: InputField['type'], title: string, extra: Partial<InputField> = {}): InputField => ({
  id,
  type,
  title,
  description: null,
  required: false,
  default: null,
  options: [],
  ...extra,
});

export const collectionInfos: CollectionStore['info'][] = [
  {
    name: 'topics',
    title: 'Topics',
    key: 'slug',
    fields: [
      field('slug', 'text', 'Slug', { required: true }),
      field('title', 'text', 'Title'),
      field('keyword', 'text', 'Keyword'),
      field('volume', 'number', 'Searches a month'),
      field('status', 'choice', 'Status', { options: ['idea', 'writing', 'published'], default: 'idea' }),
    ],
  },
  {
    name: 'posts',
    title: 'Posts',
    key: 'slug',
    fields: [
      field('slug', 'text', 'Slug', { required: true }),
      field('title', 'text', 'Title'),
      field('path', 'text', 'File'),
      field('status', 'choice', 'Status', { options: ['draft', 'edited', 'published'], default: 'draft' }),
      field('url', 'text', 'Address'),
      field('views', 'number', 'Views'),
    ],
  },
  {
    name: 'backlinks',
    title: 'Backlinks',
    key: 'url',
    fields: [
      field('url', 'text', 'Page', { required: true }),
      field('site', 'text', 'Site'),
      field('status', 'choice', 'Status', { options: ['found', 'pitched', 'replied', 'live', 'lost'], default: 'found' }),
      field('rating', 'number', 'Rating'),
    ],
  },
  {
    name: 'rankings',
    title: 'Rankings',
    key: 'keyword',
    fields: [field('keyword', 'text', 'Keyword', { required: true }), field('rank', 'number', 'Rank'), field('day', 'number', 'Day')],
  },
  // M6: the reserved collection of recorded outcomes (`outcomes: { replied }`), one row per run, as the records service
  // makes it.
  {
    name: 'outcomes',
    title: 'Outcomes',
    key: null,
    fields: [
      field('replied', 'toggle', 'Got a reply'),
      field('_workflow', 'text', 'Workflow', { description: "The run's workflow." }),
      field('_record', 'text', 'Data row', { description: 'The data row the run came from, as collection/id.' }),
    ],
  },
];

/** The outcome fields the harness's suite declares (`outcomes:` in the SEO example). */
export const demoOutcomeFields: InputField[] = [field('replied', 'toggle', 'Got a reply')];

const valueOf = (fields: RecordFields, name: string): InputValue | null => (Object.hasOwn(fields, name) ? (fields[name] ?? null) : null);

/** Applies one upsert or delete the way the records service folds a log line: the row, and its history entry. */
export function applyChange(store: CollectionStore, op: 'upsert' | 'delete', id: string, fields: RecordFields, at: number, by: RecordAuthor): RecordRow | null {
  const index = store.rows.findIndex((row) => row.id === id);
  const row = index >= 0 ? store.rows[index]! : null;
  if (op === 'delete') {
    if (!row) return null;
    store.rows.splice(index, 1);
    store.history.push({ at, id, op: 'delete', by, changes: Object.keys(row.fields).map((name) => ({ field: name, from: valueOf(row.fields, name), to: null })) });
    return null;
  }
  const merged = { ...(row?.fields ?? {}), ...fields };
  const names = new Set([...Object.keys(row?.fields ?? {}), ...Object.keys(merged)]);
  const changes = [...names].flatMap((name) => {
    const from = row ? valueOf(row.fields, name) : null;
    const to = valueOf(merged, name);
    return from === to ? [] : [{ field: name, from, to }];
  });
  if (row && changes.length === 0) return row;
  const next: RecordRow = { id, fields: merged, createdAt: row?.createdAt ?? at, updatedAt: at, by };
  if (row) store.rows[index] = next;
  else store.rows.push(next);
  store.history.push({ at, id, op: row ? 'update' : 'create', by, changes });
  return next;
}

const snapshot: RecordAuthor = { kind: 'user', runId: null, stepId: null };
const by = (kind: RecordAuthor['kind'], runId: string | null = null, stepId: string | null = null): RecordAuthor => ({ kind, runId, stepId });

function store(name: string): CollectionStore {
  return { info: collectionInfos.find((info) => info.name === name)!, rows: [], history: [] };
}

/** The rank of a keyword on a day: the SEO example's `fixtures/serp.json` moves, so the chart has real shape. */
export const serp: Array<{ keyword: string; ranks: number[] }> = [
  { keyword: 'cold brew at home', ranks: [14, 11, 9] },
  { keyword: 'best coffee shop near me', ranks: [31, 35, 29] },
  { keyword: 'latte art basics', ranks: [8, 7, 10] },
  { keyword: 'local seo for cafes', ranks: [22, 16, 12] },
  { keyword: 'coffee shop opening hours', ranks: [5, 7, 4] },
];

/** A post's views after `days` days: quick at first, then slower, scaled by how well it pulls. */
export const viewsOn = (days: number, pull: number) => Math.round(pull * (60 * days + 900 * Math.log1p(days) + 25 * Math.sin(days)));

/** The `outcomes` collection: a row per run with a recorded outcome, as `runs.outcome` writes it. */
export function outcomesStore(rows: Array<{ runId: string; workflow: string | null; record: string | null; values: RecordFields; at: number }>): CollectionStore {
  const outcomes = store('outcomes');
  for (const { runId, workflow, record, values, at } of rows) {
    applyChange(outcomes, 'upsert', runId, { ...values, ...(workflow ? { _workflow: workflow } : {}), ...(record ? { _record: record } : {}) }, at, by('user'));
  }
  return outcomes;
}

/** `runIds` names the runs that made changes: [the outreach run, the rank-check runs…]. */
export function demoCollections(runIds: { outreach: string; ranks: string[]; failed?: string }): CollectionStore[] {
  const topics = store('topics');
  const t0 = NOW - 6 * day;
  [
    ['cold-brew-at-home', 'Cold brew at home, without the gear', 'cold brew at home', 2400, 'published'],
    ['latte-art-basics', 'Latte art basics for new baristas', 'latte art basics', 1300, 'writing'],
    ['local-seo-for-cafes', 'Local SEO for cafés: a practical guide', 'local seo for cafes', 880, 'idea'],
    ['opening-hours-that-rank', 'Opening hours that rank on maps', 'coffee shop opening hours', 590, 'idea'],
    ['best-coffee-shop-near-me', 'What “best coffee shop near me” really asks', 'best coffee shop near me', 9900, 'idea'],
  ].forEach(([slug, title, keyword, volume, status], index) =>
    applyChange(topics, 'upsert', slug as string, { slug, title, keyword, volume, status } as RecordFields, t0 + index * hour, snapshot),
  );
  applyChange(topics, 'upsert', 'latte-art-basics', { status: 'writing' }, NOW - 3 * hour, by('step', null, 'writer'));

  const posts = store('posts');
  // Published a while apart; check-views has read each one's views every morning since.
  const published: Array<[string, string, number, number]> = [
    ['cold-brew-at-home', 'Cold brew at home, without the gear', 14, 1.0],
    ['opening-hours-that-rank', 'Opening hours that rank on maps', 9, 0.55],
    ['local-seo-for-cafes', 'Local SEO for cafés: a practical guide', 4, 1.6],
  ];
  published.forEach(([slug, title, age, pull], index) => {
    const at = NOW - age * day;
    applyChange(posts, 'upsert', slug, { slug, title, path: `posts/${slug}.md`, status: 'draft' }, at - 2 * hour, by('step', null, 'writer'));
    applyChange(posts, 'upsert', slug, { status: 'edited' }, at - hour, by('step', null, 'editor'));
    applyChange(posts, 'upsert', slug, { status: 'published', url: `http://127.0.0.1:47800/publish/${index + 1}` }, at, by('script', null, 'publish'));
    for (let d = 1; d <= age; d++) applyChange(posts, 'upsert', slug, { views: viewsOn(d, pull) }, at + d * day - 15 * hour, by('script', null, 'check-views'));
  });
  applyChange(posts, 'upsert', 'latte-art-basics', { slug: 'latte-art-basics', title: 'Latte art basics for new baristas', path: 'posts/latte-art-basics.md', status: 'draft' }, NOW - 2 * hour, by('step', null, 'writer'));

  const backlinks = store('backlinks');
  const b0 = NOW - 5 * day;
  [
    ['https://news.example.org/local/cafe-guide', 'news.example.org', 'live', 62],
    ['https://coffee-review.example.com/best-of-2026', 'coffee-review.example.com', 'found', 48],
    ['https://blog.example.net/brewing-tips', 'blog.example.net', 'found', 35],
    ['https://town.example.org/directory/cafes', 'town.example.org', 'replied', 54],
    ['https://foodie.example.com/roundup/cold-brew', 'foodie.example.com', 'live', 41],
    ['https://barista.example.org/resources', 'barista.example.org', 'found', 29],
  ].forEach(([url, site, status, rating], index) =>
    applyChange(backlinks, 'upsert', url as string, { url, site, status, rating } as RecordFields, b0 + index * 3 * hour, snapshot),
  );
  applyChange(backlinks, 'upsert', 'https://coffee-review.example.com/best-of-2026', { status: 'pitched' }, NOW - 26 * hour, by('script', runIds.outreach, 'send'));
  applyChange(backlinks, 'upsert', 'https://foodie.example.com/roundup/cold-brew', { status: 'lost' }, NOW - 9 * hour, by('dashboard'));
  // M6b: a row the failed run last wrote, so its "Didn't finish" shows next to the status it left.
  if (runIds.failed) applyChange(backlinks, 'upsert', 'https://barista.example.org/resources', { status: 'pitched' }, NOW - 3 * 24 * hour, by('step', runIds.failed, 'research'));

  const rankings = store('rankings');
  for (let d = 0; d < 3; d++) {
    for (const { keyword, ranks } of serp) {
      applyChange(rankings, 'upsert', keyword, { keyword, rank: ranks[d]!, day: d + 1 }, NOW - (3 - d) * day + serp.findIndex((item) => item.keyword === keyword) * 1000, by('script', runIds.ranks[d] ?? null, 'rank-check'));
    }
  }
  return [topics, posts, backlinks, rankings];
}

/** 5,000 backlinks with long and non-Latin values, a year of rankings for 12 keywords, no posts, few topics. */
export function worstCollections(): CollectionStore[] {
  const topics = store('topics');
  applyChange(topics, 'upsert', 'x', { slug: 'x', title: 'X', status: 'idea' }, NOW - day, snapshot);
  applyChange(
    topics,
    'upsert',
    'a-very-long-topic-slug-that-keeps-going-and-going-without-any-natural-break-point-at-all',
    {
      slug: 'a-very-long-topic-slug-that-keeps-going-and-going-without-any-natural-break-point-at-all',
      title: 'Recherche approfondie des intentions de recherche locales pour les cafés indépendants et les torréfacteurs artisanaux de toute la région',
      keyword: 'コーヒーショップ 営業時間 近く おすすめ 2026',
      volume: 9_876_543_210,
      status: 'writing',
    },
    NOW - 2 * hour,
    snapshot,
  );
  applyChange(topics, 'upsert', 'arabic', { slug: 'arabic', title: 'أفضل مقهى بالقرب مني', keyword: 'مقهى', volume: 0, status: 'published' }, NOW - hour, snapshot);

  const backlinks = store('backlinks');
  const statuses = ['found', 'pitched', 'replied', 'live', 'lost'];
  for (let i = 0; i < 5000; i++) {
    const host = i === 0 ? 'a-very-long-subdomain-name-that-keeps-going.regional-coffee-and-hospitality-directory.example.com' : `site-${i}.example.org`;
    const url = i === 1 ? `https://example.com/${'path-segment/'.repeat(14)}article?utm_source=newsletter&utm_campaign=autumn` : `https://${host}/posts/${i}`;
    applyChange(backlinks, 'upsert', url, { url, site: i === 3 ? null : host, status: statuses[i % 5]!, rating: i === 2 ? 9_999_999 : (i * 37) % 100 }, NOW - i * minute, snapshot);
  }
  // One row with a long history (60 changes).
  for (let i = 0; i < 60; i++) applyChange(backlinks, 'upsert', 'https://site-5.example.org/posts/5', { status: statuses[i % 5]!, rating: i }, NOW - (60 - i) * minute + 30_000, by(i % 2 ? 'script' : 'dashboard', null, i % 2 ? 'send' : null));

  const rankings = store('rankings');
  const keywords = Array.from({ length: 12 }, (_, i) => (i === 0 ? 'a keyword so long it can never fit on one line of any chart heading in this dashboard' : `keyword ${i + 1}`));
  for (let d = 0; d < 365; d++) {
    keywords.forEach((keyword, i) => applyChange(rankings, 'upsert', keyword, { keyword, rank: 1 + ((d * (i + 3) + i * 7) % 99), day: d + 1 }, NOW - (365 - d) * day + i * 1000, snapshot));
  }
  // 24 posts with three months of views: long and non-Latin titles, none, a few, and absurd counts.
  const posts = store('posts');
  for (let i = 0; i < 24; i++) {
    const slug = i === 0 ? 'a-very-long-post-slug-that-keeps-going-and-going-without-any-natural-break-point-at-all-2026' : i === 1 ? 'コーヒー' : `post-${i + 1}`;
    const title = i === 0 ? 'Recherche approfondie des intentions de recherche locales pour les cafés indépendants et les torréfacteurs artisanaux' : i === 1 ? '自宅で作るコールドブリュー' : `Post ${i + 1}`;
    applyChange(posts, 'upsert', slug, { slug, title, status: 'published', url: `https://example.com/${slug}` }, NOW - 91 * day, snapshot);
    if (i === 3) continue; // Published, never checked.
    for (let d = 1; d <= 90; d++) applyChange(posts, 'upsert', slug, { views: i === 2 ? 0 : i === 4 ? 9_876_543_210 + d * 1_234_567 : viewsOn(d, 0.2 + i * 0.4) }, NOW - (91 - d) * day, snapshot);
  }
  return [topics, posts, backlinks, rankings];
}

export function emptyCollections(): CollectionStore[] {
  return collectionInfos.map((info) => ({ info, rows: [], history: [] }));
}

export function collectionInfo(store: CollectionStore): CollectionInfo {
  return {
    ...store.info,
    count: store.rows.length,
    updatedAt: store.rows.reduce<number | null>((latest, row) => (latest === null || row.updatedAt > latest ? row.updatedAt : latest), null),
  };
}

// ---- Subagents and workflows ------------------------------------------------------------------

export const demoAgents = [
  { name: 'topic-finder', description: 'Finds topics people search for and adds them to topics.' },
  { name: 'writer', description: 'Writes a post for a topic, in the brand voice.' },
  { name: 'editor', description: 'Tightens a draft and checks its facts.' },
  { name: 'publisher', description: 'Publishes an edited post with the blog server.' },
  { name: 'prospector', description: 'Finds pages that could link to a post.' },
  { name: 'outreach', description: 'Writes a short pitch for a backlink page.' },
];

export const worstAgents = [
  ...demoAgents,
  { name: 'a-subagent-with-an-extremely-long-name-that-does-not-fit-anywhere', description: `${'A description that keeps going. '.repeat(12)}` },
  ...Array.from({ length: 23 }, (_, i) => ({ name: `helper-${i + 1}`, description: i % 3 === 0 ? null : 'Helps.' })),
];

/**
 * M6d: what the fake orchestrator does in a run, turn by turn (a subagent's turn, or an action it calls). Harness only:
 * a real run has no fixed stages.
 */
export interface Stage {
  id: string;
  agent: string;
  title: string;
  gate: GateSpec | null;
  outputs: string[];
  /** An action the orchestrator calls (no agent). */
  action?: boolean;
  /** Skipped by the fake orchestrator. */
  enabled?: boolean;
}

const actionStage = (id: string, title: string, gate: GateSpec | null = null): Stage => ({ id, agent: id, title, gate, outputs: [], action: true });
const agentStage = (id: string, title: string): Stage => ({ id, agent: id, title, gate: null, outputs: [] });

/** The fake orchestrator's stages for each demo workflow. */
export const demoWorkflowStages: Record<string, Stage[]> = {
  'write-post': [
    agentStage('writer', 'Writes a post for a topic'),
    agentStage('editor', 'Tightens the draft'),
    { ...agentStage('fact-check', 'Checks every claim against its source'), enabled: false },
    actionStage('publish', 'Publish the post', { kind: 'publish', label: 'Publish the post to the blog', cost: null }),
  ],
  outreach: [agentStage('outreach', 'Writes a pitch'), actionStage('send', 'Send the pitch', { kind: 'send', label: 'Send the pitch', cost: null })],
  'track-rankings': [actionStage('rank-check', 'Check rankings')],
  'find-pages': [agentStage('prospector', 'Finds backlink pages')],
  'check-views': [actionStage('check-views', 'Check views')],
  grow: [],
};

export function demoWorkflows(defaultWorkflow: WorkflowInfo): WorkflowInfo[] {
  const base = { description: null, inputs: [], agents: [], maxTurns: 20, tier: null, model: null };
  return [
    defaultWorkflow,
    {
      ...base,
      id: 'write-post',
      title: 'Write a post',
      description: 'The writer drafts a post for a topic, the editor tightens it, then the publish script posts it.',
      inputs: [field('slug', 'text', 'Topic slug', { required: true, description: 'The topic’s slug; the post goes to posts/<slug>.md.' }), field('title', 'text', 'Title')],
      instructions: 'Have the writer draft the post for the topic, the editor tighten it, then publish it.',
      agents: ['writer', 'editor'],
    },
    {
      ...base,
      id: 'outreach',
      title: 'Pitch a backlink',
      description: 'The outreach agent writes a pitch for the page, then the send script sends it.',
      inputs: [field('url', 'text', 'Page', { required: true, description: 'The backlink page to pitch.' })],
      instructions: 'Have the outreach agent write a pitch for the page, then send it.',
      agents: ['outreach'],
    },
    {
      ...base,
      id: 'track-rankings',
      title: 'Check rankings',
      description: 'Reads the day’s search results and records each keyword’s rank.',
      inputs: [field('day', 'number', 'Day', { default: 1 })],
      instructions: "Check the day's rankings and record each keyword's rank.",
    },
    {
      ...base,
      id: 'find-pages',
      title: 'Find backlink pages',
      description: 'The prospector adds up to two new backlink pages from the prospects list.',
      instructions: 'Have the prospector add up to two new backlink pages from the prospects list.',
      agents: ['prospector'],
    },
    {
      ...base,
      id: 'check-views',
      title: 'Check views',
      description: 'Reads each published post’s views from the blog’s stats and records them on the post.',
      instructions: "Check each published post's views and record them on the post.",
    },
    {
      ...base,
      id: 'grow',
      title: 'Grow traffic',
      description: 'Finds a topic, writes and publishes a post, then pitches it to two backlinks.',
      instructions: 'Find one new topic, have it written, edited and published, then pitch it to two backlinks.',
      agents: demoAgents.map((agent) => agent.name),
      maxTurns: 30,
    },
  ];
}

// ---- A task's messages -------------------------------------------------------------------------

export function demoMessages(start: number): RunMessage[] {
  const say = (from: string, to: string, text: string, offset: number, stepId: string | null = null): RunMessage => ({ from, to, text, at: start + offset, stepId });
  return [
    say('user', 'orchestrator', 'Find two topics we haven’t covered, then have the writer draft the stronger one.', 0),
    say('orchestrator', 'topic-finder', 'Find two topics about cafés that aren’t in the topics collection yet. Add them with status idea.', 4_000, 'topic-finder-1'),
    say('topic-finder', 'orchestrator', 'Added “opening-hours-that-rank” (590 searches a month) and “best-coffee-shop-near-me” (9,900). The second has far more volume but a broad intent.', 41_000, 'topic-finder-1'),
    say(
      'orchestrator',
      'writer',
      'Draft “opening-hours-that-rank” to posts/opening-hours-that-rank.md. Keep it under 900 words, with one clear tip per section, and upsert the posts row with status draft when you’re done.',
      45_000,
      'writer-1',
    ),
    say(
      'writer',
      'orchestrator',
      'Done: posts/opening-hours-that-rank.md, 840 words.\n\nSections:\n1. Why maps trust consistent hours\n2. Holidays: the hours everyone forgets\n3. Special hours for events\n4. Checking your listing every month\n5. What to do when hours change at short notice\n6. A quick checklist\n\nThe posts row is in with status draft. I kept the tone warm and practical, as the brand voice asks, and linked two older posts: “Cold brew at home” and “Local SEO for cafés”.',
      132_000,
      'writer-1',
    ),
    say('orchestrator', 'user', 'The draft is ready for the editor: posts/opening-hours-that-rank.md.', 136_000),
  ];
}

/** 200 messages of a long thread (the run counts 1,234 in all), with long and non-Latin texts. */
export function worstMessages(start: number): RunMessage[] {
  const names = ['orchestrator', 'a-subagent-with-an-extremely-long-name-that-does-not-fit-anywhere', 'writer', 'editor'];
  return Array.from({ length: 200 }, (_, i) => ({
    from: names[i % names.length]!,
    to: names[(i + 1) % names.length]!,
    text: i % 17 === 0 ? `${'Ein sehr langer Absatz ohne Ende. '.repeat(40)}` : i % 11 === 0 ? 'x'.repeat(900) : i % 5 === 0 ? 'これは日本語のメッセージです。下書きを確認してください。' : `Message ${i + 1}: done.`,
    at: start + i * 30_000,
    stepId: null,
  }));
}

export const toolEvent = (title: string): AgentEvent => ({ type: 'tool', id: title, name: 'Tool', kind: 'other', title, status: 'running' });
