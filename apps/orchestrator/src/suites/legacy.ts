import { existsSync, readdirSync, readFileSync, renameSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { removeTree } from '../remove-tree';
import { checkpointsGitDir } from './checkpoints';

/**
 * M6d, first start: the suites an earlier Dashagent made (listed in the old `pipelines.json`) don't load any more, so
 * their app data goes: settings and schedules (`pipelines/<id>/`), runs and checkpoints (`runs/<id>/`), their history
 * (`git/<id>/`) and dashboard builds (`dashboards/<id>/`). Their folders stay on disk. `pipelines.json` becomes
 * `pipelines.json.removed`, so this runs once. It keeps the old names on purpose: the rename skips this file.
 */

export interface LegacyCleanup {
  /** What was removed, by folder name. */
  removed: string[];
  /** The one notice for the app, or null when nothing was removed. */
  notice: string | null;
}

/** An old id (`shortId`): checked before any path is built from it, since this deletes folders. */
const OLD_ID = /^[a-z0-9]{8}$/;

/** Never stops the app starting: anything it can't do is logged and left. */
export function cleanupLegacy(dataDir: string): LegacyCleanup {
  try {
    return cleanup(dataDir);
  } catch (error) {
    console.error(`[orchestrator] The old suites' cleanup failed: ${(error as Error).message}`);
    return { removed: [], notice: null };
  }
}

/** The notice of the cleanup that ran, from `pipelines.json.removed`, on any later start too (null when none ran). */
export function legacyNotice(dataDir: string): string | null {
  const file = join(dataDir, 'pipelines.json.removed');
  return existsSync(file) ? noticeFor(listed(file).filter((entry) => OLD_ID.test(entry.id)).length) : null;
}

const noticeFor = (n: number) => (n > 0 ? `Removed ${n} old pipeline${n === 1 ? '' : 's'} made for an earlier Dashagent.` : null);

function cleanup(dataDir: string): LegacyCleanup {
  const file = join(dataDir, 'pipelines.json');
  if (!existsSync(file)) return { removed: [], notice: null };
  const current = registeredIds(dataDir);
  const removed: string[] = [];
  for (const entry of listed(file)) {
    if (!OLD_ID.test(entry.id)) continue;
    // An id the new suites list also has (never expected) keeps its runs, history and builds.
    const dirs = current.has(entry.id)
      ? [join(dataDir, 'pipelines', entry.id)]
      : [join(dataDir, 'pipelines', entry.id), join(dataDir, 'runs', entry.id), checkpointsGitDir(dataDir, entry.id), join(dataDir, 'dashboards', entry.id)];
    try {
      for (const dir of dirs) removeTree(dir);
      // The folder as the old app wrote it (a Windows path, read on any platform).
      removed.push(entry.folder?.split(/[\\/]/).filter(Boolean).pop() ?? entry.id);
    } catch (error) {
      console.error(`[orchestrator] Couldn't remove the old suite ${entry.id}'s app data: ${(error as Error).message}`);
    }
  }
  const old = join(dataDir, 'pipelines');
  if (existsSync(old) && readdirSync(old).length === 0) rmdirSync(old);
  try {
    renameSync(file, `${file}.removed`);
  } catch (error) {
    console.error(`[orchestrator] Couldn't rename pipelines.json: ${(error as Error).message}`);
  }
  return { removed, notice: noticeFor(removed.length) };
}

/** The old list's entries, read leniently: an unreadable file lists nothing. */
function listed(file: string): Array<{ id: string; folder: string | null }> {
  try {
    const value = JSON.parse(readFileSync(file, 'utf8')) as { pipelines?: unknown };
    if (!Array.isArray(value.pipelines)) return [];
    return value.pipelines.flatMap((item: unknown) => {
      const { id, folder } = (item ?? {}) as { id?: unknown; folder?: unknown };
      return typeof id === 'string' ? [{ id, folder: typeof folder === 'string' ? folder : null }] : [];
    });
  } catch {
    return [];
  }
}

function registeredIds(dataDir: string): Set<string> {
  try {
    const value = JSON.parse(readFileSync(join(dataDir, 'suites.json'), 'utf8')) as { suites?: Array<{ id?: unknown }> };
    return new Set((value.suites ?? []).map((item) => String(item.id)));
  } catch {
    return new Set();
  }
}
