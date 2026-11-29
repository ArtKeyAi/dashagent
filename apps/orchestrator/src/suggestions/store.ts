import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DashboardShape, emptySuggestState, SuggestState } from '@dashagent/suite';
import { ChangedPath, Suggestion } from '@dashagent/types';
import { z } from 'zod';
import { writeJsonAtomic } from '../runs/files';

/**
 * Where suggested updates live (M6b), all in app data, never in the suite folder:
 * - `<data>/suites/<id>/suggestions.json`: dedupe (every key and what became of it) and the learning loop's merges;
 * - `<data>/suites/<id>/dashboard-shape.json`: the shape the dashboard was last made for;
 * - `<data>/suites/<id>/suggestions/<suggestionId>/`: `suggestion.json`, the draft's files (`after/`), the files it
 *   was drafted over (`base/`) and its build (`build/bundle.js`). Not under `<data>/dashboards/`, whose prune deletes
 *   old builds.
 */

/** Decided suggestions kept for the list and their diffs; older ones are removed. */
const DECIDED_KEPT = 20;

const suiteDir = (dataDir: string, suiteId: string) => join(dataDir, 'suites', suiteId);
export const stateFile = (dataDir: string, suiteId: string) => join(suiteDir(dataDir, suiteId), 'suggestions.json');
export const shapeFile = (dataDir: string, suiteId: string) => join(suiteDir(dataDir, suiteId), 'dashboard-shape.json');
export const suggestionsDir = (dataDir: string, suiteId: string) => join(suiteDir(dataDir, suiteId), 'suggestions');
export const suggestionDir = (dataDir: string, suiteId: string, suggestionId: string) => join(suggestionsDir(dataDir, suiteId), suggestionId);

/** A suggestion as stored: the API's view, and what its draft was made over. */
export const StoredSuggestion = Suggestion.extend({
  /** The hash of the dashboard's sources (`readSources`) the draft is laid over; a different one means a rebase. */
  over: z.string().nullable(),
});
export type StoredSuggestion = z.infer<typeof StoredSuggestion>;

/** One file of a draft: its bytes in the dashboard it was drafted over, and in the draft (null where it isn't). */
export interface DraftFile {
  path: string;
  change: ChangedPath['change'];
  base: Buffer | null;
  after: Buffer | null;
}

function readJson<T>(file: string, schema: z.ZodType<T>): T | null {
  if (!existsSync(file)) return null;
  try {
    return schema.parse(JSON.parse(readFileSync(file, 'utf8')));
  } catch (error) {
    // Kept aside, not deleted, like the other app-data files.
    const aside = `${file.slice(0, -'.json'.length)}.invalid-${Date.now()}.json`;
    renameSync(file, aside);
    console.error(`[orchestrator] ${file} was invalid (${(error as Error).message.split('\n')[0]}); kept it as ${aside}.`);
    return null;
  }
}

export const readState = (dataDir: string, suiteId: string): SuggestState => readJson(stateFile(dataDir, suiteId), SuggestState) ?? emptySuggestState();
export const saveState = (dataDir: string, suiteId: string, state: SuggestState) => writeJsonAtomic(stateFile(dataDir, suiteId), state);

const ShapeFile = z.object({ version: z.literal(1), at: z.number(), shape: DashboardShape });
export type ShapeFile = z.infer<typeof ShapeFile>;
export const readShape = (dataDir: string, suiteId: string): ShapeFile | null => readJson(shapeFile(dataDir, suiteId), ShapeFile);
export const saveShape = (dataDir: string, suiteId: string, shape: DashboardShape, at: number) =>
  writeJsonAtomic(shapeFile(dataDir, suiteId), { version: 1, at, shape } satisfies ShapeFile);

export const view = ({ over: _over, ...suggestion }: StoredSuggestion): Suggestion => suggestion;

export function readSuggestion(dataDir: string, suiteId: string, suggestionId: string): StoredSuggestion | null {
  const stored = readJson(join(suggestionDir(dataDir, suiteId, suggestionId), 'suggestion.json'), StoredSuggestion);
  return stored && stored.id === suggestionId && stored.suiteId === suiteId ? stored : null;
}

export function saveSuggestion(dataDir: string, suggestion: StoredSuggestion): void {
  writeJsonAtomic(join(suggestionDir(dataDir, suggestion.suiteId, suggestion.id), 'suggestion.json'), suggestion);
}

/** Every stored suggestion of a suite, oldest first. */
export function listStored(dataDir: string, suiteId: string): StoredSuggestion[] {
  let ids: string[];
  try {
    ids = readdirSync(suggestionsDir(dataDir, suiteId));
  } catch {
    return [];
  }
  return ids
    .flatMap((id) => {
      const stored = readSuggestion(dataDir, suiteId, id);
      return stored ? [stored] : [];
    })
    .sort((a, b) => a.createdAt - b.createdAt);
}

/** A suggestion by id, in whichever suite holds it. */
export function findSuggestion(dataDir: string, suggestionId: string): StoredSuggestion | null {
  let suites: string[];
  try {
    suites = readdirSync(join(dataDir, 'suites'));
  } catch {
    return null;
  }
  for (const suiteId of suites) {
    if (existsSync(suggestionDir(dataDir, suiteId, suggestionId))) return readSuggestion(dataDir, suiteId, suggestionId);
  }
  return null;
}

const sideFile = (dataDir: string, suggestion: Pick<Suggestion, 'id' | 'suiteId'>, side: 'base' | 'after', path: string) =>
  join(suggestionDir(dataDir, suggestion.suiteId, suggestion.id), side, ...path.split('/'));

/** The draft's files with their bytes. */
export function readDraft(dataDir: string, suggestion: StoredSuggestion): DraftFile[] {
  const bytes = (side: 'base' | 'after', path: string) => {
    const file = sideFile(dataDir, suggestion, side, path);
    return existsSync(file) ? readFileSync(file) : null;
  };
  return suggestion.files.map(({ path, change }) => ({ path, change, base: change === 'added' ? null : bytes('base', path), after: change === 'deleted' ? null : bytes('after', path) }));
}

/** Replaces the draft's files (`base/` and `after/`). */
export function saveDraft(dataDir: string, suggestion: Pick<Suggestion, 'id' | 'suiteId'>, files: DraftFile[]): void {
  const dir = suggestionDir(dataDir, suggestion.suiteId, suggestion.id);
  for (const side of ['base', 'after'] as const) rmSync(join(dir, side), { recursive: true, force: true, maxRetries: 3 });
  for (const file of files) {
    for (const side of ['base', 'after'] as const) {
      const data = file[side];
      if (data === null) continue;
      const target = sideFile(dataDir, suggestion, side, file.path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, data);
    }
  }
}

const buildFile = (dataDir: string, suggestion: Pick<Suggestion, 'id' | 'suiteId'>) => join(suggestionDir(dataDir, suggestion.suiteId, suggestion.id), 'build', 'bundle.js');

export function saveBuild(dataDir: string, suggestion: Pick<Suggestion, 'id' | 'suiteId'>, script: string): void {
  const file = buildFile(dataDir, suggestion);
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, script, 'utf8');
  renameSync(temp, file);
}

export function removeBuild(dataDir: string, suggestion: Pick<Suggestion, 'id' | 'suiteId'>): void {
  rmSync(dirname(buildFile(dataDir, suggestion)), { recursive: true, force: true, maxRetries: 3 });
}

/** `dashboards.bundle { suggestionId }`: a waiting suggestion's draft build. */
export function draftBundle(dataDir: string, suiteId: string, suggestionId: string): { buildId: string; script: string } {
  const suggestion = readSuggestion(dataDir, suiteId, suggestionId);
  if (!suggestion) throw new Error(`There is no suggestion ${suggestionId} for this suite.`);
  if (suggestion.state !== 'pending') throw new Error(`This suggestion is ${suggestion.state}: it has no draft to show.`);
  const file = buildFile(dataDir, suggestion);
  if (!suggestion.buildId || !existsSync(file)) throw new Error("This suggestion's draft hasn't built.");
  return { buildId: suggestion.buildId, script: readFileSync(file, 'utf8') };
}

/** Removes the oldest decided suggestions past `DECIDED_KEPT`. */
export function pruneDecided(dataDir: string, suiteId: string): void {
  const decided = listStored(dataDir, suiteId).filter((suggestion) => suggestion.state !== 'pending');
  for (const suggestion of decided.slice(0, Math.max(0, decided.length - DECIDED_KEPT))) {
    rmSync(suggestionDir(dataDir, suiteId, suggestion.id), { recursive: true, force: true, maxRetries: 3 });
  }
}
