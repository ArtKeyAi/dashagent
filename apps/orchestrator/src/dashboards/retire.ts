import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { PipelineChange } from '@dashagent/types';
import { recordChange, type NewChange } from '../changes';
import type { ServiceContext } from '../context';
import { openCheckpoints, type Checkpoints } from '../pipelines/checkpoints';
import { noteAppWrite } from '../pipelines/edit/app-writes';
import { writeJsonAtomic } from '../runs/files';

/**
 * M6b decision 2: dashboards made from the generic template (Overview, Outputs, Data, History, Parameters) are removed
 * on upgrade, once per pipeline, at the orchestrator's start. Each removal is a checkpoint and a change of kind
 * `retire` by you, so History shows it and undo brings the dashboard back. The pipeline's own files (`rules.md`,
 * `preferences.md`, the parameters in `pipeline.yaml`) stay, and the pipeline shows "Create pipeline" again.
 */

/** The old template's page ids. A dashboard whose `App.tsx` lists three or more of them is old. */
export const OLD_TEMPLATE_PAGES = ['overview', 'outputs', 'data', 'history', 'parameters'] as const;
export const RETIRE_SUMMARY = 'Removed the old dashboard (M6b)';
/** Written in app data once a pipeline was looked at, so a dashboard brought back by undo is never removed again. */
export const retireMarker = (dataDir: string, pipelineId: string) => join(dataDir, 'pipelines', pipelineId, 'dashboard-retire.json');
/**
 * Written after the first start that looked at every pipeline: from then on only the pipelines it couldn't read are
 * looked at. A pipeline added later has a dashboard made after the upgrade (a Create may use any page ids), so it's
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

/** True when the pipeline folder's `dashboard/App.tsx` lists at least three of the old template's page ids. Pure. */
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

/** Every file under `dashboard/`, relative to the pipeline folder with forward slashes. */
function dashboardFiles(folder: string, dir = 'dashboard'): string[] {
  return readdirSync(join(folder, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return dashboardFiles(folder, path);
    return entry.isFile() || entry.isSymbolicLink() ? [path] : [];
  });
}

/** What the removal reuses from the dashboards service (its `DashboardInternals`), so a removal refreshes the build. */
export interface RetireInternals {
  checkpoints(pipelineId: string): Promise<Checkpoints>;
  recordChange(pipelineId: string, change: NewChange): Promise<PipelineChange>;
}

export interface Retired {
  pipelineId: string;
  changeId: string;
}

/**
 * Looks at each pipeline once (a marker in `<data>/pipelines/<id>/`) and removes an old-template dashboard as one
 * `retire` change. Pipelines it can't read are left for the next start. Never throws: a failure is logged and the
 * other pipelines go on. Returns what it removed.
 */
export async function retireOldDashboards(
  context: Pick<ServiceContext, 'dataDir' | 'emit' | 'call'>,
  internals?: RetireInternals,
): Promise<Retired[]> {
  const { dataDir } = context;
  const use: RetireInternals = internals ?? {
    async checkpoints(pipelineId) {
      const { folder } = await context.call('pipelines.get', { pipelineId });
      const checkpoints = openCheckpoints({ dataDir, pipelineId, folder });
      await checkpoints.ensureRepo();
      return checkpoints;
    },
    async recordChange(pipelineId, change) {
      return recordChange(context, pipelineId, change, await use.checkpoints(pipelineId));
    },
  };
  let pipelines;
  try {
    pipelines = await context.call('pipelines.list', {});
  } catch (error) {
    console.error(`[orchestrator] Couldn't list the pipelines to retire old dashboards: ${(error as Error).message}`);
    return [];
  }

  const retired: Retired[] = [];
  const pass = readPass(dataDir);
  const pending: string[] = [];
  for (const { id: pipelineId, folder } of pipelines) {
    const marker = retireMarker(dataDir, pipelineId);
    if (existsSync(marker)) continue;
    if (pass && !pass.pending.includes(pipelineId)) {
      // Added since the first pass: its dashboard is the new kind, whatever its page ids.
      writeJsonAtomic(marker, { version: 1, checkedAt: Date.now(), changeId: null });
      continue;
    }
    if (!existsSync(folder)) {
      pending.push(pipelineId);
      continue;
    }
    try {
      if (!isOldTemplateDashboard(folder)) {
        writeJsonAtomic(marker, { version: 1, checkedAt: Date.now(), changeId: null });
        continue;
      }
      const checkpoints = await use.checkpoints(pipelineId);
      // Edits not yet in a checkpoint (yours, by hand) are committed first, so undo brings back the dashboard as it was.
      await checkpoints.commitPaths(['dashboard'], 'Changes before the edit');
      const files = dashboardFiles(folder);
      // Marked before the removal: a crash part-way leaves the dashboard rather than ever removing one undo restored.
      writeJsonAtomic(marker, { version: 1, checkedAt: Date.now(), changeId: null });
      noteAppWrite(pipelineId, files);
      rmSync(join(folder, 'dashboard'), { recursive: true, force: true, maxRetries: 3 });
      // Each file by name: git's pathspec for a folder that's gone matches nothing.
      const commit = await checkpoints.commitPaths(files, RETIRE_SUMMARY);
      if (!commit) continue;
      const change = await use.recordChange(pipelineId, { kind: 'retire', by: 'you', summary: RETIRE_SUMMARY, request: null, commit });
      writeJsonAtomic(marker, { version: 1, checkedAt: Date.now(), changeId: change.id });
      retired.push({ pipelineId, changeId: change.id });
    } catch (error) {
      if (!existsSync(marker)) pending.push(pipelineId);
      console.error(`[orchestrator] Couldn't retire the old dashboard of ${pipelineId}: ${(error as Error).message}`);
    }
  }
  try {
    writeJsonAtomic(retirePass(dataDir), { version: 1, at: Date.now(), pending });
  } catch (error) {
    console.error(`[orchestrator] Couldn't save the old dashboards' pass: ${(error as Error).message}`);
  }
  return retired;
}
