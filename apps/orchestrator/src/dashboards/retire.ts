import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { SuiteChange } from '@dashagent/types';
import { recordChange, type NewChange } from '../changes';
import type { ServiceContext } from '../context';
import { openCheckpoints, type Checkpoints } from '../suites/checkpoints';
import { noteAppWrite } from '../suites/edit/app-writes';
import { writeJsonAtomic } from '../runs/files';

/**
 * M6b decision 2: dashboards made from the generic template (Overview, Outputs, Data, History, Parameters) are removed
 * on upgrade, once per suite, at the orchestrator's start. Each removal is a checkpoint and a change of kind
 * `retire` by you, so History shows it and undo brings the dashboard back. The suite's own files (`rules.md`,
 * `preferences.md`, the parameters in `suite.yaml`) stay, and the suite shows "Create dashboard" again.
 */

/** The old template's page ids. A dashboard whose `App.tsx` lists three or more of them is old. */
export const OLD_TEMPLATE_PAGES = ['overview', 'outputs', 'data', 'history', 'parameters'] as const;
export const RETIRE_SUMMARY = 'Removed the old dashboard (M6b)';
/** Written in app data once a suite was looked at, so a dashboard brought back by undo is never removed again. */
export const retireMarker = (dataDir: string, suiteId: string) => join(dataDir, 'suites', suiteId, 'dashboard-retire.json');
/**
 * Written after the first start that looked at every suite: from then on only the suites it couldn't read are
 * looked at. A suite added later has a dashboard made after the upgrade (a Create may use any page ids), so it's
 * never removed.
 */
export const retirePass = (dataDir: string) => join(dataDir, 'dashboard-retire.json');

function readPass(dataDir: string): { pending: string[] } | null {
  try {
    const pass = JSON.parse(readFileSync(retirePass(dataDir), 'utf8')) as { pending?: unknown };
    return { pending: Array.isArray(pass.pending) ? pass.pending.filter((id): id is string => typeof id === 'string') : [] };
  } catch {
    return null;
  }
}

const PAGE_ID = /\bid:\s*['"`]([^'"`]+)['"`]/g;

/** True when the suite folder's `dashboard/App.tsx` lists at least three of the old template's page ids. Pure. */
export function isOldTemplateDashboard(folder: string): boolean {
  let app: string;
  try {
    app = readFileSync(join(folder, 'dashboard', 'App.tsx'), 'utf8');
  } catch {
    return false;
  }
  const ids = new Set([...app.matchAll(PAGE_ID)].map((match) => match[1]!));
  return OLD_TEMPLATE_PAGES.filter((id) => ids.has(id)).length >= 3;
}

/** Every file under `dashboard/`, relative to the suite folder with forward slashes. */
function dashboardFiles(folder: string, dir = 'dashboard'): string[] {
  return readdirSync(join(folder, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return dashboardFiles(folder, path);
    return entry.isFile() || entry.isSymbolicLink() ? [path] : [];
  });
}

/** What the removal reuses from the dashboards service (its `DashboardInternals`), so a removal refreshes the build. */
export interface RetireInternals {
  checkpoints(suiteId: string): Promise<Checkpoints>;
  recordChange(suiteId: string, change: NewChange): Promise<SuiteChange>;
}

export interface Retired {
  suiteId: string;
  changeId: string;
}

/**
 * Looks at each suite once (a marker in `<data>/suites/<id>/`) and removes an old-template dashboard as one
 * `retire` change. Suites it can't read are left for the next start. Never throws: a failure is logged and the
 * other suites go on. Returns what it removed.
 */
export async function retireOldDashboards(
  context: Pick<ServiceContext, 'dataDir' | 'emit' | 'call'>,
  internals?: RetireInternals,
): Promise<Retired[]> {
  const { dataDir } = context;
  const use: RetireInternals = internals ?? {
    async checkpoints(suiteId) {
      const { folder } = await context.call('suites.get', { suiteId });
      const checkpoints = openCheckpoints({ dataDir, suiteId, folder });
      await checkpoints.ensureRepo();
      return checkpoints;
    },
    async recordChange(suiteId, change) {
      return recordChange(context, suiteId, change, await use.checkpoints(suiteId));
    },
  };
  let suites;
  try {
    suites = await context.call('suites.list', {});
  } catch (error) {
    console.error(`[orchestrator] Couldn't list the suites to retire old dashboards: ${(error as Error).message}`);
    return [];
  }

  const retired: Retired[] = [];
  const pass = readPass(dataDir);
  const pending: string[] = [];
  for (const { id: suiteId, folder } of suites) {
    const marker = retireMarker(dataDir, suiteId);
    if (existsSync(marker)) continue;
    if (pass && !pass.pending.includes(suiteId)) {
      // Added since the first pass: its dashboard is the new kind, whatever its page ids.
      writeJsonAtomic(marker, { version: 1, checkedAt: Date.now(), changeId: null });
      continue;
    }
    if (!existsSync(folder)) {
      pending.push(suiteId);
      continue;
    }
    try {
      if (!isOldTemplateDashboard(folder)) {
        writeJsonAtomic(marker, { version: 1, checkedAt: Date.now(), changeId: null });
        continue;
      }
      const checkpoints = await use.checkpoints(suiteId);
      // Edits not yet in a checkpoint (yours, by hand) are committed first, so undo brings back the dashboard as it was.
      await checkpoints.commitPaths(['dashboard'], 'Changes before the edit');
      const files = dashboardFiles(folder);
      // Marked before the removal: a crash part-way leaves the dashboard rather than ever removing one undo restored.
      writeJsonAtomic(marker, { version: 1, checkedAt: Date.now(), changeId: null });
      noteAppWrite(suiteId, files);
      rmSync(join(folder, 'dashboard'), { recursive: true, force: true, maxRetries: 3 });
      // Each file by name: git's pathspec for a folder that's gone matches nothing.
      const commit = await checkpoints.commitPaths(files, RETIRE_SUMMARY);
      if (!commit) continue;
      const change = await use.recordChange(suiteId, { kind: 'retire', by: 'you', summary: RETIRE_SUMMARY, request: null, commit });
      writeJsonAtomic(marker, { version: 1, checkedAt: Date.now(), changeId: change.id });
      retired.push({ suiteId, changeId: change.id });
    } catch (error) {
      if (!existsSync(marker)) pending.push(suiteId);
      console.error(`[orchestrator] Couldn't retire the old dashboard of ${suiteId}: ${(error as Error).message}`);
    }
  }
  try {
    writeJsonAtomic(retirePass(dataDir), { version: 1, at: Date.now(), pending });
  } catch (error) {
    console.error(`[orchestrator] Couldn't save the old dashboards' pass: ${(error as Error).message}`);
  }
  return retired;
}
