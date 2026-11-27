import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DashboardShape, emptySuggestState, SuggestState } from '@dashagent/pipeline';
import { ChangedPath, Suggestion } from '@dashagent/types';
import { z } from 'zod';
import { writeJsonAtomic } from '../runs/files';

/**
 * Where suggested updates live (M6b), all in app data, never in the pipeline folder:
 * - `<data>/pipelines/<id>/suggestions.json`: dedupe (every key and what became of it) and the learning loop's merges;
 * - `<data>/pipelines/<id>/dashboard-shape.json`: the shape the dashboard was last made for;
 * - `<data>/pipelines/<id>/suggestions/<suggestionId>/`: `suggestion.json`, the draft's files (`after/`), the files it
 *   was drafted over (`base/`) and its build (`build/bundle.js`). Not under `<data>/dashboards/`, whose prune deletes
 *   old builds.
 */

/** Decided suggestions kept for the list and their diffs; older ones are removed. */
const DECIDED_KEPT = 20;

const pipelineDir = (dataDir: string, pipelineId: string) => join(dataDir, 'pipelines', pipelineId);
export const stateFile = (dataDir: string, pipelineId: string) => join(pipelineDir(dataDir, pipelineId), 'suggestions.json');
export const shapeFile = (dataDir: string, pipelineId: string) => join(pipelineDir(dataDir, pipelineId), 'dashboard-shape.json');
export const suggestionsDir = (dataDir: string, pipelineId: string) => join(pipelineDir(dataDir, pipelineId), 'suggestions');
export const suggestionDir = (dataDir: string, pipelineId: string, suggestionId: string) => join(suggestionsDir(dataDir, pipelineId), suggestionId);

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

export const readState = (dataDir: string, pipelineId: string): SuggestState => readJson(stateFile(dataDir, pipelineId), SuggestState) ?? emptySuggestState();
export const saveState = (dataDir: string, pipelineId: string, state: SuggestState) => writeJsonAtomic(stateFile(dataDir, pipelineId), state);

const ShapeFile = z.object({ version: z.literal(1), at: z.number(), shape: DashboardShape });
export type ShapeFile = z.infer<typeof ShapeFile>;
export const readShape = (dataDir: string, pipelineId: string): ShapeFile | null => readJson(shapeFile(dataDir, pipelineId), ShapeFile);
export const saveShape = (dataDir: string, pipelineId: string, shape: DashboardShape, at: number) =>
  writeJsonAtomic(shapeFile(dataDir, pipelineId), { version: 1, at, shape } satisfies ShapeFile);

export const view = ({ over: _over, ...suggestion }: StoredSuggestion): Suggestion => suggestion;

export function readSuggestion(dataDir: string, pipelineId: string, suggestionId: string): StoredSuggestion | null {
  const stored = readJson(join(suggestionDir(dataDir, pipelineId, suggestionId), 'suggestion.json'), StoredSuggestion);
  return stored && stored.id === suggestionId && stored.pipelineId === pipelineId ? stored : null;
}

export function saveSuggestion(dataDir: string, suggestion: StoredSuggestion): void {
  writeJsonAtomic(join(suggestionDir(dataDir, suggestion.pipelineId, suggestion.id), 'suggestion.json'), suggestion);
}

/** Every stored suggestion of a pipeline, oldest first. */
export function listStored(dataDir: string, pipelineId: string): StoredSuggestion[] {
  let ids: string[];
  try {
    ids = readdirSync(suggestionsDir(dataDir, pipelineId));
  } catch {
    return [];
  }
  return ids
    .flatMap((id) => {
      const stored = readSuggestion(dataDir, pipelineId, id);
      return stored ? [stored] : [];
    })
    .sort((a, b) => a.createdAt - b.createdAt);
}

/** A suggestion by id, in whichever pipeline holds it. */
export function findSuggestion(dataDir: string, suggestionId: string): StoredSuggestion | null {
  let pipelines: string[];
  try {
    pipelines = readdirSync(join(dataDir, 'pipelines'));
  } catch {
    return null;
  }
  for (const pipelineId of pipelines) {
    if (existsSync(suggestionDir(dataDir, pipelineId, suggestionId))) return readSuggestion(dataDir, pipelineId, suggestionId);
  }
  return null;
}

const sideFile = (dataDir: string, suggestion: Pick<Suggestion, 'id' | 'pipelineId'>, side: 'base' | 'after', path: string) =>
  join(suggestionDir(dataDir, suggestion.pipelineId, suggestion.id), side, ...path.split('/'));

/** The draft's files with their bytes. */
export function readDraft(dataDir: string, suggestion: StoredSuggestion): DraftFile[] {
  const bytes = (side: 'base' | 'after', path: string) => {
    const file = sideFile(dataDir, suggestion, side, path);
    return existsSync(file) ? readFileSync(file) : null;
  };
  return suggestion.files.map(({ path, change }) => ({ path, change, base: change === 'added' ? null : bytes('base', path), after: change === 'deleted' ? null : bytes('after', path) }));
}

/** Replaces the draft's files (`base/` and `after/`). */
export function saveDraft(dataDir: string, suggestion: Pick<Suggestion, 'id' | 'pipelineId'>, files: DraftFile[]): void {
  const dir = suggestionDir(dataDir, suggestion.pipelineId, suggestion.id);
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

const buildFile = (dataDir: string, suggestion: Pick<Suggestion, 'id' | 'pipelineId'>) => join(suggestionDir(dataDir, suggestion.pipelineId, suggestion.id), 'build', 'bundle.js');

export function saveBuild(dataDir: string, suggestion: Pick<Suggestion, 'id' | 'pipelineId'>, script: string): void {
  const file = buildFile(dataDir, suggestion);
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, script, 'utf8');
  renameSync(temp, file);
}

export function removeBuild(dataDir: string, suggestion: Pick<Suggestion, 'id' | 'pipelineId'>): void {
  rmSync(dirname(buildFile(dataDir, suggestion)), { recursive: true, force: true, maxRetries: 3 });
}

/** `dashboards.bundle { suggestionId }`: a waiting suggestion's draft build. */
export function draftBundle(dataDir: string, pipelineId: string, suggestionId: string): { buildId: string; script: string } {
  const suggestion = readSuggestion(dataDir, pipelineId, suggestionId);
  if (!suggestion) throw new Error(`There is no suggestion ${suggestionId} for this pipeline.`);
  if (suggestion.state !== 'pending') throw new Error(`This suggestion is ${suggestion.state}: it has no draft to show.`);
  const file = buildFile(dataDir, suggestion);
  if (!suggestion.buildId || !existsSync(file)) throw new Error("This suggestion's draft hasn't built.");
  return { buildId: suggestion.buildId, script: readFileSync(file, 'utf8') };
}

/** Removes the oldest decided suggestions past `DECIDED_KEPT`. */
export function pruneDecided(dataDir: string, pipelineId: string): void {
  const decided = listStored(dataDir, pipelineId).filter((suggestion) => suggestion.state !== 'pending');
  for (const suggestion of decided.slice(0, Math.max(0, decided.length - DECIDED_KEPT))) {
    rmSync(suggestionDir(dataDir, pipelineId, suggestion.id), { recursive: true, force: true, maxRetries: 3 });
  }
}
