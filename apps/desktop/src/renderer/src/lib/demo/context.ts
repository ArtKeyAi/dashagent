import { CONTEXT_BUDGET, CONTEXT_NOTES_LIMIT } from '@dashagent/types';
import type { ContextInfo, ContextItem, ContextScope, PipelineDetail, StepContextSummary } from '@dashagent/types';
import type { DemoContext, Handler } from './backend';

/**
 * Development only: context (M6c) in memory, for the app, each pipeline and each of its subagents.
 * - Demo: app-wide notes, `bhived-context.md` and a fetched pricing page; every pipeline has notes, a style guide and a
 *   brand guide PDF (read by path); its first subagent has notes and a file, its second a page.
 * - Worst case: 40 app-wide items with long and non-Latin names, a page whose address is 2,000 characters, notes near
 *   the limit, and every scope over the 64 KB budget. Fetches are slow and some fail; a PDF is refused app-wide.
 * - Empty: nothing anywhere.
 * A scope's store is made on first read. `sent` follows the orchestrator's rule: text from the most specific scope
 * first (step, pipeline, app), oldest first within each, until the budget is spent.
 */

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;
const KB = 1024;

/** The title the context editor gives the file picker (`PICK_TITLE` in `context/describe.ts`). */
const PICK_TITLE = 'Add a file to context';

const TEXT_TYPES = new Set(['md', 'markdown', 'txt', 'csv', 'tsv', 'json', 'yaml', 'yml', 'html', 'htm', 'xml']);

interface Store {
  notes: string;
  items: ContextItem[];
}

export function contextDemo(context: DemoContext, previous: Record<string, Handler>): Record<string, Handler> {
  const { emit, sleep, fixture, request } = context;
  const worst = fixture === 'worst';
  const stores = new Map<string, Store>();
  let made = 0;
  let picks = 0;
  let pageCalls = 0;

  const id = () => `ctx${(++made).toString(36).padStart(5, '0')}`.slice(-8);
  const keyOf = (scope: ContextScope) =>
    scope.kind === 'app' ? 'app' : scope.kind === 'pipeline' ? `pipeline:${scope.pipelineId}` : `step:${scope.pipelineId}:${scope.agent}`;

  const agentsOf = async (pipelineId: string): Promise<string[]> => {
    try {
      const detail = (await request('pipelines.get', { pipelineId })) as PipelineDetail;
      return detail.agents.map((agent) => agent.name);
    } catch {
      return [];
    }
  };

  const store = async (scope: ContextScope): Promise<Store> => {
    const key = keyOf(scope);
    let found = stores.get(key);
    if (!found) {
      found = await seed(scope);
      stores.set(key, found);
    }
    return found;
  };

  const seed = async (scope: ContextScope): Promise<Store> => {
    const now = Date.now();
    if (fixture === 'empty') return { notes: '', items: [] };
    if (scope.kind === 'app') return worst ? worstApp(now, id) : demoApp(now, id);
    if (scope.kind === 'pipeline') return worst ? worstPipeline(now, id) : demoPipeline(now, id);
    const index = (await agentsOf(scope.pipelineId)).indexOf(scope.agent);
    return worst ? worstStep(index, now, id) : demoStep(index, now, id);
  };

  /** The scopes a step in this scope inherits, most specific first. */
  const chain = (scope: ContextScope): ContextScope[] => {
    if (scope.kind === 'app') return [scope];
    const pipeline: ContextScope = { kind: 'pipeline', pipelineId: scope.pipelineId };
    return scope.kind === 'pipeline' ? [scope, { kind: 'app' }] : [scope, pipeline, { kind: 'app' }];
  };

  const info = async (scope: ContextScope): Promise<ContextInfo> => {
    const own = await store(scope);
    let bytes = 0;
    const over: string[] = [];
    for (const each of chain(scope)) {
      for (const item of (await store(each)).items) {
        if (!item.text) continue;
        if (bytes + item.size <= CONTEXT_BUDGET) bytes += item.size;
        else over.push(item.name);
      }
    }
    return structuredClone({ scope, notes: own.notes, items: own.items, sent: { bytes, budget: CONTEXT_BUDGET, over } });
  };

  const changed = async (scope: ContextScope): Promise<ContextInfo> => {
    emit({ name: 'context.changed', payload: { scope } });
    return info(scope);
  };

  const findItem = (found: Store, itemId: string): ContextItem => {
    const item = found.items.find((each) => each.id === itemId);
    if (!item) throw new Error('That item was removed from the context.');
    return item;
  };

  const handlers = {
    'context.get': async ({ scope }: { scope: ContextScope }) => {
      await sleep(worst ? 700 : 250);
      return info(scope);
    },

    'context.steps': async ({ pipelineId }: { pipelineId: string }) => {
      await sleep(200);
      const summaries: StepContextSummary[] = [];
      for (const agent of await agentsOf(pipelineId)) {
        const found = await store({ kind: 'step', pipelineId, agent });
        if (found.notes.trim() || found.items.length) summaries.push({ agent, notes: found.notes.trim() !== '', items: found.items.length });
      }
      // Context kept for a subagent the pipeline no longer has.
      for (const [key, found] of stores) {
        const [kind, owner, agent] = key.split(':');
        if (kind !== 'step' || owner !== pipelineId || !agent || summaries.some((s) => s.agent === agent)) continue;
        if (found.notes.trim() || found.items.length) summaries.push({ agent, notes: found.notes.trim() !== '', items: found.items.length });
      }
      return summaries;
    },

    'context.setNotes': async ({ scope, notes }: { scope: ContextScope; notes: string }) => {
      await sleep(worst ? 900 : 300);
      if (notes.length > CONTEXT_NOTES_LIMIT) throw new Error(`Notes can hold at most ${CONTEXT_NOTES_LIMIT.toLocaleString('en-US')} characters.`);
      (await store(scope)).notes = notes;
      return changed(scope);
    },

    'context.addFile': async ({ scope, path }: { scope: ContextScope; path: string }) => {
      await sleep(worst ? 1600 : 600);
      const name = path.split(/[\\/]/).pop() || path;
      const type = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
      const text = TEXT_TYPES.has(type);
      if (scope.kind === 'app' && !text) {
        throw new Error(`The app-wide context takes text files only, and ${name} isn’t one. Add it to a pipeline or a step instead: steps read it by its path.`);
      }
      if (worst && type === 'zip') throw new Error(`Couldn’t copy ${name}: it’s 212 MB, and context files can be at most 5 MB.`);
      const found = await store(scope);
      const size = text ? 2 * KB + ((name.length * 977) % (14 * KB)) : 1.8 * 1024 * KB;
      const item: ContextItem = { id: id(), kind: 'file', name, source: path, size: Math.round(size), text, addedAt: Date.now(), fetchedAt: null };
      // A file with the same name replaces the copy that was there.
      found.items = [...found.items.filter((each) => !(each.kind === 'file' && each.name === name)), item];
      return changed(scope);
    },

    'context.addPage': async ({ scope, url }: { scope: ContextScope; url: string }) => {
      await sleep(worst ? 2600 : 1100);
      const parsed = new URL(url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('Only http and https pages can be added.');
      if (worst && ++pageCalls % 2 === 1) {
        throw new Error(
          `Couldn’t fetch ${url}: the site answered 403 Forbidden. Some sites refuse apps; save the page from your browser and add it as a file instead.`,
        );
      }
      const found = await store(scope);
      const now = Date.now();
      const item: ContextItem = { id: id(), kind: 'page', name: titleOf(parsed), source: url, size: 3 * KB + ((url.length * 131) % (9 * KB)), text: true, addedAt: now, fetchedAt: now };
      found.items = [...found.items, item];
      return changed(scope);
    },

    'context.refreshPage': async ({ scope, itemId }: { scope: ContextScope; itemId: string }) => {
      await sleep(worst ? 2200 : 900);
      const found = await store(scope);
      const item = findItem(found, itemId);
      if (item.kind !== 'page') throw new Error('Only web pages can be fetched again.');
      if (worst && (item.source ?? '').length > 500) {
        throw new Error('Couldn’t fetch the page again: the request timed out after 30 seconds. The copy from before is kept.');
      }
      found.items = found.items.map((each) => (each.id === itemId ? { ...each, fetchedAt: Date.now(), size: each.size + 211 } : each));
      return changed(scope);
    },

    'context.remove': async ({ scope, itemId }: { scope: ContextScope; itemId: string }) => {
      await sleep(worst ? 700 : 250);
      const found = await store(scope);
      findItem(found, itemId);
      found.items = found.items.filter((each) => each.id !== itemId);
      return changed(scope);
    },

    // The context editor asks the system picker for a file; answer with one worth adding to context.
    'files.pickFile': async (params: { title: string; extensions: string[] }) => {
      if (params.title !== PICK_TITLE) return (previous['files.pickFile'] as (p: unknown) => unknown)(params);
      await sleep(350);
      const choices = worst ? worstPicks : demoPicks;
      return { path: choices[picks++ % choices.length] };
    },
  };

  return handlers as unknown as Record<string, Handler>;
}

function titleOf(url: URL): string {
  const site = url.hostname.replace(/^www\./, '');
  const brand = site.split('.')[0] ?? site;
  const last = url.pathname.split('/').filter(Boolean).pop();
  const page = last ? decodeURIComponent(last).replace(/[-_]+/g, ' ') : 'Home';
  const cap = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
  return `${cap(page)} · ${cap(brand)}`;
}

const demoPicks = [
  'C:\\Users\\you\\Documents\\Bhived\\brand-voice.md',
  'C:\\Users\\you\\Documents\\Bhived\\customer-faq.txt',
  'C:\\Users\\you\\Documents\\Bhived\\brand-guide.pdf',
];

const worstPicks = [
  'C:\\Users\\Aleksandra Wiśniewska-Kowalczyk\\OneDrive - Northwind Traders International\\Dokumenty\\四半期レポート\\northwind-quarterly-investor-update-final-v12-approved-by-legal-and-the-board.md',
  'C:\\Users\\Aleksandra Wiśniewska-Kowalczyk\\Downloads\\brand-guide-2026.pdf',
  'C:\\Users\\Aleksandra Wiśniewska-Kowalczyk\\Downloads\\everything.zip',
];

// ---- Demo ----

function demoApp(now: number, id: () => string): Store {
  return {
    notes: [
      '# Bhived',
      '',
      'Bhived is a shared lesson network for AI agents: agents ask it before hard tasks and write back what worked.',
      '',
      '- **Audience:** developers who run coding agents every day, mostly solo or in small teams.',
      '- **Voice:** plain, direct English. Short sentences. No hype, no "revolutionary".',
      '- **Never** promise a private team tier: every key reads and writes the public brain.',
    ].join('\n'),
    items: [
      file(id, 'bhived-context.md', 'C:\\Users\\you\\Documents\\Bhived\\bhived-context.md', 8.4 * KB, now - 9 * day),
      page(id, 'Pricing · Bhived', 'https://bhived.com/pricing', 3.1 * KB, now - 6 * day, now - 3 * day),
    ],
  };
}

function demoPipeline(now: number, id: () => string): Store {
  return {
    notes: 'Posts go out on Tuesdays. Link to the docs, never the home page. Every post ends with one clear next step.',
    items: [
      file(id, 'style-guide.md', 'C:\\Users\\you\\Documents\\Bhived\\style-guide.md', 5.2 * KB, now - 4 * day),
      { ...file(id, 'brand-guide.pdf', 'C:\\Users\\you\\Documents\\Bhived\\brand-guide.pdf', 2.4 * 1024 * KB, now - 4 * day), text: false },
    ],
  };
}

function demoStep(index: number, now: number, id: () => string): Store {
  if (index === 0) {
    return {
      notes: 'Keep titles under 60 characters. Write for someone who has never heard of us.',
      items: [file(id, 'voice-examples.md', 'C:\\Users\\you\\Documents\\Bhived\\voice-examples.md', 6.7 * KB, now - 2 * day)],
    };
  }
  if (index === 1) {
    return { notes: '', items: [page(id, 'Getting started · Bhived docs', 'https://bhived.com/docs/getting-started', 11.2 * KB, now - day, now - 5 * hour)] };
  }
  return { notes: '', items: [] };
}

// ---- Worst case ----

const longUrl = `https://intranet.northwind-traders-international.example.com/sites/marketing/Shared%20Documents/Forms/AllItems.aspx?id=${encodeURIComponent(
  '/sites/marketing/Shared Documents/Brand/Guidelines/2026/',
)}${'&viewid=7f3c2a1e-9b8d-4c6e-a5f4-3e2d1c0b9a8f&FolderCTID=0x012000A1B2C3D4E5F6&RootFolder=%2Fsites%2Fmarketing%2FShared%20Documents%2FBrand'.repeat(14)}`.slice(0, 2000);

const worstNames = [
  'northwind-quarterly-investor-update-final-v12-approved-by-legal-and-the-board-of-directors.md',
  '四半期レポート_北米市場の顧客セグメント分析と価格戦略.md',
  'Пресс-релиз о запуске новой линейки продуктов.txt',
  'دليل العلامة التجارية والأسلوب.md',
  'J.md',
  'Quarterly investor update draft 3.md',
  'Q3 Board Deck — FINAL (revised) v12 [approved].txt',
  'customer-interviews-2026-transcripts-unedited.csv',
  'Benachrichtigungseinstellungen-und-Datenschutzrichtlinien.md',
];

function worstApp(now: number, id: () => string): Store {
  const items: ContextItem[] = [];
  let files = 0;
  for (let i = 0; i < 40; i++) {
    const at = now - (40 - i) * 7 * hour;
    if (i === 3) items.push(page(id, 'Brand guidelines 2026 — Marketing — Northwind Traders International SharePoint Online document library', longUrl, 38 * KB, at, now - 400 * day));
    else if (i % 5 === 1) items.push(page(id, `Pricing, plans and enterprise options ${i} · Northwind`, `https://northwind.example.com/pricing/enterprise/plan-${i}`, 4 * KB + i * 97, at, now - (i % 9) * day - 20 * minute));
    else {
      const name = files < worstNames.length ? worstNames[files]! : `research-note-${String(i).padStart(2, '0')}.md`;
      files++;
      items.push(file(id, name, `C:\\Users\\Aleksandra Wiśniewska-Kowalczyk\\OneDrive - Northwind Traders International\\Dokumenty\\Kontekst\\${name}`, 3 * KB + ((i * 1733) % (6 * KB)), at));
    }
  }
  const paragraph =
    'Northwind sells refurbished warehouse equipment to small logistics firms in Poland, Germany and Japan. Our buyers are operations managers, not engineers: explain the value in money and hours, never in specifications. ';
  return { notes: `# Kontekst — 会社について\n\n${paragraph.repeat(Math.floor((CONTEXT_NOTES_LIMIT - 300) / paragraph.length))}`, items };
}

function worstPipeline(now: number, id: () => string): Store {
  return {
    notes: 'Every post needs legal review before it’s published. Używaj polskich znaków. 日本語の記事は敬語で書いてください。',
    items: [
      file(id, 'style-guide-with-every-rule-the-team-ever-agreed-on-including-the-ones-nobody-follows.md', 'C:\\Users\\Aleksandra Wiśniewska-Kowalczyk\\Documents\\style-guide.md', 48 * KB, now - 30 * day),
      file(id, 'glossary.md', 'C:\\Users\\Aleksandra Wiśniewska-Kowalczyk\\Documents\\glossary.md', 22 * KB, now - 20 * day),
      { ...file(id, 'brand-guide-2026-print-ready-cmyk.pdf', 'C:\\Users\\Aleksandra Wiśniewska-Kowalczyk\\Downloads\\brand-guide-2026-print-ready-cmyk.pdf', 4.9 * 1024 * KB, now - 20 * day), text: false },
      { ...file(id, 'hero.png', 'C:\\Users\\Aleksandra Wiśniewska-Kowalczyk\\Pictures\\hero.png', 1.2 * 1024 * KB, now - 10 * day), text: false },
    ],
  };
}

function worstStep(index: number, now: number, id: () => string): Store {
  if (index < 0) return { notes: '', items: [] };
  return {
    notes: index % 2 === 0 ? 'Nigdy nie obiecuj terminów dostawy. 納期は約束しないでください。' : '',
    items:
      index % 3 === 2
        ? []
        : [
            file(id, `examples-for-step-${index + 1}-${'very-long-'.repeat(3)}name.md`, 'C:\\Users\\Aleksandra Wiśniewska-Kowalczyk\\Documents\\examples.md', 30 * KB, now - day),
            page(id, 'Konkurencja — porównanie cen', 'https://konkurencja.example.pl/porownanie-cen', 12 * KB, now - day, now - 2 * hour),
          ],
  };
}

function file(id: () => string, name: string, source: string, size: number, addedAt: number): ContextItem {
  return { id: id(), kind: 'file', name, source, size: Math.round(size), text: true, addedAt, fetchedAt: null };
}

function page(id: () => string, name: string, source: string, size: number, addedAt: number, fetchedAt: number): ContextItem {
  return { id: id(), kind: 'page', name, source, size: Math.round(size), text: true, addedAt, fetchedAt };
}
