import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathProblem } from '@dashagent/dashboard/check';
import type { ChangedPath } from '@dashagent/types';
import { resolvePath } from '../files';

/**
 * An edit job's copy of the pipeline (M5 "Edit jobs"): what's copied out, and which of its files the agent changed.
 * Changes are measured against what was copied, not against the folder now, so a run that writes meanwhile keeps its
 * files: only files the job itself changed go back.
 */

/** Files bigger than this stay out of the copy (and so can't be changed by the job). */
export const STAGE_FILE_LIMIT = 1_000_000;
/** Folders never copied: big, generated, or history. */
const SKIPPED = new Set(['.git', 'node_modules', '.venv', '__pycache__']);

/** What was copied: path → a hash of its bytes. */
export type Snapshot = Map<string, string>;

const hashOf = (data: Buffer) => createHash('sha1').update(data).digest('hex');

/** True for a path a job may copy, change and copy back: not `.git`, not the generated per-agent files. */
const editable = (path: string) => pathProblem(path, 'write') === null;

/** Every editable regular file under `root`, relative with forward slashes. Links aren't followed. */
function walk(root: string, visit: (path: string, full: string) => void, relative = ''): void {
  for (const entry of readdirSync(join(root, relative), { withFileTypes: true })) {
    const path = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (!SKIPPED.has(entry.name.toLowerCase()) && editable(path)) walk(root, visit, path);
    } else if (entry.isFile() && editable(path)) {
      visit(path, join(root, path));
    }
  }
}

/** Copies the pipeline folder into `stage` (made fresh), and returns what it copied. */
export function stagePipeline(folder: string, stage: string): Snapshot {
  rmSync(stage, { recursive: true, force: true });
  mkdirSync(stage, { recursive: true });
  const snapshot: Snapshot = new Map();
  walk(folder, (path, full) => {
    if (lstatSync(full).size > STAGE_FILE_LIMIT) return;
    const data = readFileSync(full);
    mkdirSync(dirname(join(stage, path)), { recursive: true });
    writeFileSync(join(stage, path), data);
    snapshot.set(path, hashOf(data));
  });
  return snapshot;
}

/** What the job changed in its copy, by path. */
export function stagedChanges(stage: string, snapshot: Snapshot): ChangedPath[] {
  const changes: ChangedPath[] = [];
  const seen = new Set<string>();
  walk(stage, (path, full) => {
    seen.add(path);
    const before = snapshot.get(path);
    if (before === undefined) changes.push({ path, change: 'added' });
    else if (before !== hashOf(readFileSync(full))) changes.push({ path, change: 'modified' });
  });
  for (const path of snapshot.keys()) if (!seen.has(path)) changes.push({ path, change: 'deleted' });
  return changes.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** The changed paths whose file in the folder isn't what was copied any more (something else wrote it meanwhile). */
export function changedSince(folder: string, snapshot: Snapshot, changes: ChangedPath[]): string[] {
  return changes
    .filter(({ path }) => {
      const full = join(folder, ...path.split('/'));
      const now = lstatSync(full, { throwIfNoEntry: false })?.isFile() ? hashOf(readFileSync(full)) : undefined;
      return now !== snapshot.get(path);
    })
    .map((change) => change.path);
}

/** Copies the changed files back into the pipeline folder, each path checked like a dashboard's write. */
export function applyChanges(stage: string, folder: string, changes: ChangedPath[]): void {
  writeFiles(
    folder,
    changes.map(({ path, change }) => ({ path, data: change === 'deleted' ? null : readFileSync(join(stage, path)) })),
  );
}

/** Writes files into the pipeline folder (null deletes one), each path checked like a dashboard's write. */
export function writeFiles(folder: string, files: Array<{ path: string; data: Buffer | null }>): void {
  const root = realpathSync.native(folder);
  for (const { path, data } of files) {
    const target = resolvePath(root, path, 'write');
    if (data === null) {
      rmSync(target, { force: true });
      removeEmptyParents(root, dirname(target));
    } else {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, data);
    }
  }
}

/** A file's bytes in the folder, or null when it isn't there (or isn't a plain file). */
export function fileBytes(folder: string, path: string): Buffer | null {
  const full = join(folder, ...path.split('/'));
  return lstatSync(full, { throwIfNoEntry: false })?.isFile() ? readFileSync(full) : null;
}

/** A folder emptied by deletes goes too, so an undone Create leaves no empty `dashboard/` behind. */
function removeEmptyParents(folder: string, dir: string): void {
  let current = dir;
  while (current.length > folder.length && current.startsWith(folder)) {
    try {
      if (readdirSync(current).length > 0) return;
      rmdirSync(current);
    } catch {
      return;
    }
    current = dirname(current);
  }
}
