import { lstatSync, readFileSync } from 'node:fs';
import { basename, isAbsolute, join } from 'node:path';
import {
  APP_CONTEXT_DIR,
  CONTEXT_ITEMS_FILE,
  CONTEXT_NOTES_FILE,
  isSafeAgentName,
  PIPELINE_CONTEXT_DIR,
  planContext,
  readContextItems,
  readContextNotes,
  readPromptContext,
  stepContextPath,
  type PromptContext,
} from '@dashagent/pipeline';
import type { ContextApi, ContextInfo, ContextScope, StepContextSummary } from '@dashagent/types';
import { recordChange } from '../changes';
import { HOST_ORIGIN, type CallOrigin, type ServiceContext } from '../context';
import type { HandlerGroup } from '../handlers';
import { openCheckpoints } from '../pipelines/checkpoints';
import { noteAppWrite } from '../pipelines/edit/app-writes';
import { fetchPage, type Fetch } from './page';
import { addItem, classifyFile, findItem, FILE_LIMIT, itemView, pageFileName, readScope, removeItem, replaceItem, writeNotes } from './store';

/**
 * Context for the agents (M6c): the app-wide, pipeline and step scopes, their notes, copied files and fetched pages.
 * Steps, tasks, coordinators, chats and the dashboard builder read them through `readPromptContext` in
 * `@dashagent/pipeline`. You change them in the app, or the chat behind a confirm card; a dashboard never can.
 * A pipeline's or a step's change is one recorded change (kind `context`) with undo; the app-wide context isn't versioned.
 */

export type ContextMethods = keyof ContextApi;

export const ONLY_YOU_CONTEXT = "Only you change context, in the app or in the chat behind a confirm card: a dashboard's message can't.";

/** The app-wide context's folder. */
export const appContextDir = (dataDir: string) => join(dataDir, APP_CONTEXT_DIR);

/** What a session's prompt carries: the app-wide context and, with a pipeline folder, the pipeline's and its steps'. */
export const promptContextFor = (dataDir: string, folder: string | null): PromptContext =>
  readPromptContext({ appDir: appContextDir(dataDir), folder });

/** Only the app (the host) and the chat, outside a turn a dashboard started, may change context. */
const mayWrite = (origin: CallOrigin) => (origin.by === 'host' || origin.by === 'chat') && !origin.fromDashboard;

export interface ContextServiceOptions {
  /** Tests: a fake web. */
  fetch?: Fetch;
  now?: () => number;
}

interface Resolved {
  scope: ContextScope;
  /** The scope's folder. */
  dir: string;
  /** The pipeline it belongs to; null for the app-wide context. */
  pipeline: { id: string; folder: string } | null;
  /** The scope's folder relative to the pipeline folder; null for the app-wide context. */
  relative: string | null;
  /** How History and the summaries name it. */
  label: string;
}

export function createContextService(
  context: ServiceContext,
  { fetch: fetchImpl, now = Date.now }: ContextServiceOptions = {},
): HandlerGroup<ContextMethods> & { closeAll: () => Promise<void> } {
  const appDir = appContextDir(context.dataDir);

  async function resolve(scope: ContextScope): Promise<Resolved> {
    if (scope.kind === 'app') return { scope, dir: appDir, pipeline: null, relative: null, label: 'the app-wide context' };
    const detail = await context.call('pipelines.get', { pipelineId: scope.pipelineId });
    const pipeline = { id: detail.id, folder: detail.folder };
    if (scope.kind === 'pipeline') {
      return { scope, dir: join(detail.folder, ...PIPELINE_CONTEXT_DIR.split('/')), pipeline, relative: PIPELINE_CONTEXT_DIR, label: "the pipeline's context" };
    }
    if (!isSafeAgentName(scope.agent) || !detail.agents.some((agent) => agent.name === scope.agent)) {
      throw new Error(`"${scope.agent}" isn't a subagent of "${detail.name}".`);
    }
    const relative = stepContextPath(scope.agent);
    return { scope, dir: join(detail.folder, ...relative.split('/')), pipeline, relative, label: `${scope.agent}'s context` };
  }

  /** The scope as the API shows it, with what a step in it gets (`sent`), planned the way the prompts are. */
  function info(resolved: Resolved): ContextInfo {
    const { scope, dir, pipeline } = resolved;
    const stored = readScope(dir);
    const all = readPromptContext({ appDir, folder: pipeline?.folder ?? null });
    const seen: PromptContext =
      scope.kind === 'app' ? { app: all.app, pipeline: null, steps: {} } : scope.kind === 'pipeline' ? { ...all, steps: {} } : all;
    const plan = planContext(seen, scope.kind === 'step' ? scope.agent : null);
    return { scope, notes: stored.notes, items: stored.items.map(itemView), sent: { bytes: plan.bytes, budget: plan.budget, over: plan.over } };
  }

  // One write at a time per scope folder, so two adds never race for items.json.
  const queues = new Map<string, Promise<unknown>>();
  function serialized<T>(key: string, task: () => Promise<T>): Promise<T> {
    const run = (queues.get(key) ?? Promise.resolve()).then(task);
    queues.set(key, run.catch(() => undefined));
    return run;
  }

  /**
   * One write: `change` edits the scope's folder and returns the paths it wrote (relative to the folder) and a summary.
   * In a pipeline, the paths are committed alone and recorded as a `context` change; the app hears `context.changed`.
   */
  async function write(
    scope: ContextScope,
    origin: CallOrigin,
    change: (resolved: Resolved) => Promise<{ paths: string[]; summary: string }> | { paths: string[]; summary: string },
  ): Promise<ContextInfo> {
    if (!mayWrite(origin)) throw new Error(ONLY_YOU_CONTEXT);
    const resolved = await resolve(scope);
    await serialized(resolved.dir, async () => {
      const { pipeline, relative } = resolved;
      const checkpoints = pipeline && openCheckpoints({ dataDir: context.dataDir, pipelineId: pipeline.id, folder: pipeline.folder });
      const inFolder = (paths: string[]) => paths.map((path) => `${relative}/${path}`);
      if (checkpoints) {
        await checkpoints.ensureRepo();
        // Edits to the scope's files that no checkpoint has yet are committed first, so undoing this change keeps them.
        await checkpoints.commitPaths(inFolder([CONTEXT_NOTES_FILE, CONTEXT_ITEMS_FILE]), 'Changes before the context change', { force: true });
      }
      const { paths, summary } = await change(resolved);
      if (!checkpoints || !pipeline) return;
      noteAppWrite(pipeline.id, inFolder(paths));
      // Forced: the context is versioned whatever the folder's own .gitignore says.
      const commit = await checkpoints.commitPaths(inFolder(paths), `Context: ${summary}`, { force: true });
      if (!commit) return;
      await recordChange(
        { dataDir: context.dataDir, emit: context.emit, now },
        pipeline.id,
        { kind: 'context', by: origin.by === 'chat' ? 'chat' : 'you', summary, request: null, commit },
        checkpoints,
      );
    });
    context.emit({ name: 'context.changed', payload: { scope } });
    return info(resolved);
  }

  /** Reads a file to copy in, with its checks: a full path to a regular file (not a link), at most 5 MB. */
  function readSource(path: string, appWide: boolean): { name: string; bytes: Buffer; text: boolean } {
    if (!isAbsolute(path)) throw new Error("Give the file's full path on this computer.");
    let stats;
    try {
      stats = lstatSync(path);
    } catch {
      throw new Error(`There's no file at ${path}.`);
    }
    if (stats.isSymbolicLink()) throw new Error(`${path} is a link: add the file it points to.`);
    if (!stats.isFile()) throw new Error(`${path} isn't a file.`);
    const name = basename(path);
    if (stats.size > FILE_LIMIT) throw new Error(`${name} is over 5 MB, the most a context file can be.`);
    const bytes = readFileSync(path);
    return { name, bytes, ...classifyFile(name, bytes, appWide) };
  }

  return {
    async 'context.get'({ scope }) {
      return info(await resolve(scope));
    },
    async 'context.steps'({ pipelineId }) {
      const detail = await context.call('pipelines.get', { pipelineId });
      return detail.agents.flatMap(({ name }): StepContextSummary[] => {
        if (!isSafeAgentName(name)) return [];
        const dir = join(detail.folder, ...stepContextPath(name).split('/'));
        const notes = readContextNotes(dir) !== '';
        const items = readContextItems(dir).length;
        return notes || items > 0 ? [{ agent: name, notes, items }] : [];
      });
    },
    'context.setNotes'({ scope, notes }, origin: CallOrigin = HOST_ORIGIN) {
      return write(scope, origin, ({ dir, label }) => {
        writeNotes(dir, notes);
        return { paths: [CONTEXT_NOTES_FILE], summary: notes.trim() ? `Changed the notes in ${label}` : `Cleared the notes in ${label}` };
      });
    },
    async 'context.addFile'({ scope, path }, origin: CallOrigin = HOST_ORIGIN) {
      if (!mayWrite(origin)) throw new Error(ONLY_YOU_CONTEXT);
      const source = readSource(path, scope.kind === 'app');
      return write(scope, origin, ({ dir, label }) => {
        const { item, paths } = addItem(dir, { kind: 'file', fileName: source.name, data: source.bytes, source: path, text: source.text, fetchedAt: null }, now());
        return { paths, summary: `Added ${item.name} to ${label}` };
      });
    },
    async 'context.addPage'({ scope, url }, origin: CallOrigin = HOST_ORIGIN) {
      if (!mayWrite(origin)) throw new Error(ONLY_YOU_CONTEXT);
      await resolve(scope);
      const page = await fetchPage(url, fetchImpl ? { fetch: fetchImpl } : {});
      return write(scope, origin, ({ dir, label }) => {
        const { item, paths } = addItem(dir, { kind: 'page', fileName: pageFileName(page.title), name: page.title, data: page.text, source: url, text: true, fetchedAt: now() }, now());
        return { paths, summary: `Added the page "${item.name}" to ${label}` };
      });
    },
    async 'context.refreshPage'({ scope, itemId }, origin: CallOrigin = HOST_ORIGIN) {
      if (!mayWrite(origin)) throw new Error(ONLY_YOU_CONTEXT);
      const { dir } = await resolve(scope);
      const item = findItem(dir, itemId);
      if (item.kind !== 'page' || !item.source) throw new Error(`${item.name} is a file, not a page: only pages are refreshed.`);
      const page = await fetchPage(item.source, fetchImpl ? { fetch: fetchImpl } : {});
      return write(scope, origin, ({ dir: scopeDir, label }) => {
        const { item: refreshed, paths } = replaceItem(scopeDir, itemId, page.text, { name: page.title, fetchedAt: now() });
        return { paths, summary: `Refreshed the page "${refreshed.name}" in ${label}` };
      });
    },
    'context.remove'({ scope, itemId }, origin: CallOrigin = HOST_ORIGIN) {
      return write(scope, origin, ({ dir, label }) => {
        const { item, paths } = removeItem(dir, itemId);
        return { paths, summary: `Removed ${item.name} from ${label}` };
      });
    },
    async closeAll() {
      await Promise.allSettled([...queues.values()]);
    },
  };
}
