import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MANIFEST_FILE, PIPELINE_CONTEXT_DIR, RULES_FILE, LEARNED_RULES_FILE, PREFERENCES_FILE } from '@dashagent/pipeline';
import type { PendingReview } from '@dashagent/types';
import type { ServiceContext } from '../../context';
import { STAGE_FILE_LIMIT, writeFiles } from '../../dashboards/edits/staging';
import { gitBlobId } from '../checkpoints';
import { appWritesSince } from './app-writes';
import { checkWrites, oneAtATime } from './apply';
import { changedFiles, createReview, type FileEdit } from './reviews';

/**
 * The chat's after-turn sweep (M6 "Editing by chat, reviewed before kept"). The chat agent works in the pipeline
 * folder, so it can write the definition files directly. At the start of each pipeline-chat turn the chat takes a
 * snapshot; after the turn, every definition file the agent changed is put back as it was and its version parked as a
 * review (Keep or Discard). The app's own writes during the turn (noted in `app-writes.ts`) are left alone.
 *
 * The chat calls `snapshotTurn` when a turn starts and `sweepTurn` when it ends.
 */

/** The files that define what a pipeline does: anything a run would use. Outputs and records aren't among them. */
const DEFINITION_FILES = [MANIFEST_FILE, RULES_FILE, LEARNED_RULES_FILE, PREFERENCES_FILE, '.mcp.json'];
// M6c: the pipeline's and its steps' context too, so the chat agent's own file writes there wait for Keep, like its tools' confirm cards.
const DEFINITION_DIRS = ['agents', 'skills', 'scripts', 'bin', 'dashboard', 'hooks', PIPELINE_CONTEXT_DIR];
const SKIPPED = new Set(['.git', 'node_modules', '.venv', '__pycache__']);

export interface TurnSnapshot {
  pipelineId: string;
  folder: string;
  /** When the turn started: app writes from then on aren't swept. */
  at: number;
  /** Each definition file's blob id and bytes at the start. Files over 1 MB aren't kept, and aren't swept. */
  files: Map<string, { blob: string; data: Buffer }>;
}

/** The definition files now, by path (forward slashes). Links aren't followed; files over 1 MB are left out. */
function definitionFiles(folder: string): Map<string, Buffer> {
  const found = new Map<string, Buffer>();
  const add = (path: string) => {
    const full = join(folder, ...path.split('/'));
    const stats = lstatSync(full, { throwIfNoEntry: false });
    if (stats?.isFile() && stats.size <= STAGE_FILE_LIMIT) found.set(path, readFileSync(full));
  };
  const walk = (dir: string) => {
    let entries;
    try {
      entries = readdirSync(join(folder, ...dir.split('/')), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory() && !SKIPPED.has(entry.name.toLowerCase())) walk(path);
      else if (entry.isFile()) add(path);
    }
  };
  DEFINITION_FILES.forEach(add);
  DEFINITION_DIRS.forEach(walk);
  return found;
}

/** Records the definition files as a turn starts. */
export function snapshotTurn(pipelineId: string, folder: string, now = Date.now()): TurnSnapshot {
  const files = new Map<string, { blob: string; data: Buffer }>();
  for (const [path, data] of definitionFiles(folder)) files.set(path, { blob: gitBlobId(data), data });
  return { pipelineId, folder, at: now, files };
}

/**
 * After the turn: the definition files that changed since the snapshot, except those the app wrote meanwhile, go back
 * to their bytes at the start (files the agent created are deleted), and the agent's versions wait in a review with
 * source `sweep`. Null when the agent changed none.
 */
export function sweepTurn(context: Pick<ServiceContext, 'dataDir' | 'emit'>, snapshot: TurnSnapshot): Promise<PendingReview | null> {
  const { pipelineId, folder } = snapshot;
  return oneAtATime(pipelineId, async () => {
    const now = definitionFiles(folder);
    const app = appWritesSince(pipelineId, snapshot.at);
    const paths = [...new Set([...snapshot.files.keys(), ...now.keys()])].filter((path) => !app.has(path)).sort();
    const files: FileEdit[] = changedFiles(
      paths.map((path) => {
        const before = snapshot.files.get(path)?.data ?? null;
        const after = now.get(path) ?? null;
        return { path, change: before === null ? 'added' : after === null ? 'deleted' : 'modified', before, after };
      }),
    );
    if (files.length === 0) return null;
    // Put back first, so no run uses the agent's version even for the time the check takes.
    writeFiles(
      folder,
      files.map((file) => ({ path: file.path, data: file.before })),
    );
    const checked = await checkWrites(
      context.dataDir,
      pipelineId,
      folder,
      new Map(files.map((file) => [file.path, file.after])),
    ).catch((error: unknown) => {
      console.error(`[orchestrator] Couldn't check the chat agent's edits: ${(error as Error).message}`);
      return null;
    });
    const names = files.map((file) => file.path);
    const broken = checked && checked.problems.length > 0 ? " (as it is, the pipeline doesn't load)" : '';
    const summary = `The chat agent changed ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}${broken}`;
    try {
      return createReview(context, { pipelineId, source: 'sweep', summary, safety: checked?.safety ?? [], files });
    } catch (error) {
      // Nothing parked: the agent's versions go back rather than being lost.
      writeFiles(
        folder,
        files.map((file) => ({ path: file.path, data: file.after })),
      );
      throw error;
    }
  });
}
