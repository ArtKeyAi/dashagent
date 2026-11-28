import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  CONTEXT_ITEMS_FILE,
  CONTEXT_NOTES_FILE,
  parseContextItems,
  PIPELINE_CONTEXT_DIR,
  readContextItems,
  STEP_CONTEXT_DIR,
  type StoredContextItem,
} from '@dashagent/pipeline';
import type { ChangedPath, ContextScope } from '@dashagent/types';
import { UndoConflictError, type Checkpoints } from '../pipelines/checkpoints';
import { freeFile, saveItems } from './store';

/**
 * Undoing a pipeline's or a step's context change (M6c). Every change rewrites the scope's `items.json`, so reverting
 * an older change's commit would clash with every later one. Like a learned rule, it's undone item by item instead:
 * what it added comes back out, what it removed comes back (under a free name), and what it refreshed goes back to how
 * it was, unless something changed it since (a clash). Notes go back only when they're still as the change left them.
 */

/** The scope folder (relative to the pipeline folder) a path is in, or null when it isn't in a pipeline's context. */
export function contextScopeDir(path: string): string | null {
  if (!path.startsWith(`${PIPELINE_CONTEXT_DIR}/`)) return null;
  const rest = path.slice(PIPELINE_CONTEXT_DIR.length + 1).split('/');
  if (rest[0] !== STEP_CONTEXT_DIR) return PIPELINE_CONTEXT_DIR;
  return rest.length > 2 ? `${PIPELINE_CONTEXT_DIR}/${STEP_CONTEXT_DIR}/${rest[1]}` : null;
}

/** The context scopes a change's files are in, for `context.changed`. */
export function contextScopesOf(pipelineId: string, paths: string[]): ContextScope[] {
  const dirs = new Set(paths.map(contextScopeDir).filter((dir): dir is string => dir !== null));
  return [...dirs].map((dir) =>
    dir === PIPELINE_CONTEXT_DIR ? { kind: 'pipeline', pipelineId } : { kind: 'step', pipelineId, agent: dir.split('/').at(-1)! },
  );
}

const same = (a: Buffer | null, b: Buffer | null) => (a === null || b === null ? a === b : a.equals(b));
const sameItem = (a: StoredContextItem, b: StoredContextItem) => JSON.stringify(a) === JSON.stringify(b);

interface ScopeUndo {
  scope: string;
  dir: string;
  items: StoredContextItem[];
  /** Files to remove and to write, relative to the scope's folder. */
  remove: string[];
  write: Array<{ file: string; data: Buffer }>;
  /** The notes to put back: null removes them; undefined leaves them. */
  notes?: Buffer | null;
}

/**
 * Undoes one context change, committed alone. Every clash is found before anything is written, so a refused undo leaves
 * the folder as it was. Undefined when its files aren't all in a context folder: the caller reverts the commit.
 */
export async function undoContext(
  change: { commit: string; summary: string; files: ChangedPath[] },
  checkpoints: Checkpoints,
  folder: string,
): Promise<string | null | undefined> {
  const dirs = change.files.map((file) => contextScopeDir(file.path));
  if (dirs.length === 0 || dirs.some((dir) => dir === null)) return undefined;
  const parent = `${change.commit}~1`;
  const blob = (commit: string, path: string) => checkpoints.blob(commit, path).catch(() => null);

  const plans: ScopeUndo[] = [];
  for (const scope of new Set(dirs as string[])) {
    const dir = join(folder, ...scope.split('/'));
    const itemsAt = async (commit: string) => parseContextItems((await blob(commit, `${scope}/${CONTEXT_ITEMS_FILE}`))?.toString('utf8') ?? '');
    const before = await itemsAt(parent);
    const after = await itemsAt(change.commit);
    const plan: ScopeUndo = { scope, dir, items: readContextItems(dir), remove: [], write: [] };

    for (const added of after.filter((item) => !before.some((old) => old.id === item.id))) {
      const now = plan.items.find((item) => item.id === added.id);
      if (!now) continue;
      plan.remove.push(now.file);
      plan.items = plan.items.filter((item) => item !== now);
    }
    for (const old of before) {
      const then = after.find((item) => item.id === old.id);
      const now = plan.items.find((item) => item.id === old.id);
      const bytesBefore = () => blob(parent, `${scope}/${old.file}`);
      if (!then) {
        // Removed by the change: back under a free name, unless it's there again.
        if (now) continue;
        const data = await bytesBefore();
        if (data === null) continue;
        const file = freeFile(dir, plan.items, old.file.split('/').at(-1)!);
        plan.write.push({ file, data });
        plan.items = [...plan.items, { ...old, file }].sort((a, b) => a.addedAt - b.addedAt);
      } else if (!sameItem(old, then) && now) {
        // Refreshed by the change: back, unless it changed again since.
        if (!sameItem(now, then)) throw new UndoConflictError([`${scope}/${now.file}`]);
        const data = await bytesBefore();
        if (data === null) continue;
        if (now.file !== old.file) plan.remove.push(now.file);
        plan.write.push({ file: old.file, data });
        plan.items = plan.items.map((item) => (item.id === old.id ? old : item));
      }
    }

    const notesPath = `${scope}/${CONTEXT_NOTES_FILE}`;
    if (change.files.some((file) => file.path === notesPath)) {
      const file = join(dir, CONTEXT_NOTES_FILE);
      const [then, was] = [await blob(change.commit, notesPath), await blob(parent, notesPath)];
      const now = existsSync(file) ? readFileSync(file) : null;
      if (same(now, then)) plan.notes = was;
      else if (!same(now, was)) throw new UndoConflictError([notesPath]);
    }
    plans.push(plan);
  }

  const touched = new Set<string>();
  for (const plan of plans) {
    for (const file of plan.remove) {
      rmSync(join(plan.dir, file), { force: true });
      touched.add(`${plan.scope}/${file}`);
    }
    for (const { file, data } of plan.write) {
      mkdirSync(dirname(join(plan.dir, file)), { recursive: true });
      writeFileSync(join(plan.dir, file), data);
      touched.add(`${plan.scope}/${file}`);
    }
    if (!sameItems(plan.items, readContextItems(plan.dir))) {
      saveItems(plan.dir, plan.items);
      touched.add(`${plan.scope}/${CONTEXT_ITEMS_FILE}`);
    }
    if (plan.notes !== undefined) {
      const file = join(plan.dir, CONTEXT_NOTES_FILE);
      if (plan.notes === null) rmSync(file, { force: true });
      else writeFileSync(file, plan.notes);
      touched.add(`${plan.scope}/${CONTEXT_NOTES_FILE}`);
    }
  }
  if (touched.size === 0) return null;
  return checkpoints.commitPaths([...touched], `Undo context: ${change.summary}`, { force: true });
}

const sameItems = (a: StoredContextItem[], b: StoredContextItem[]) => a.length === b.length && a.every((item, index) => sameItem(item, b[index]!));
