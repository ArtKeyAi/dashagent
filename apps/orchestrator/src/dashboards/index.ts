import type { EditJob, InputValues, PipelineChange, PipelineDetail } from '@dashagent/types';
import type { ServiceContext } from '../context';
import { notBuilt, type HandlerGroup } from '../handlers';
import { openCheckpoints, type Checkpoints } from '../pipelines/checkpoints';
import { buildDashboard, createBuilds, type Builds, type Compiler } from './build';
import { dashboardCall } from './call';
import { createChanges, type NewChange } from './changes';
import { forwardFrameEvents, sendFrame } from './events';
import { existingPath } from './files';
import { readParameters, writeParameterValues } from './parameters';

/**
 * Dashboards, parameters and changes (M5 task 5); the edit jobs (Create, dashboard changes, parameter saves) are
 * task 6 and plug into `internals` below.
 */

export type DashboardMethods =
  | 'pipelines.create'
  | 'dashboards.get'
  | 'dashboards.change'
  | 'dashboards.stop'
  | 'dashboards.bundle'
  | 'dashboards.filePath'
  | 'dashboards.call'
  | 'pipelines.parameters'
  | 'pipelines.setParameters'
  | 'pipelines.changes'
  | 'pipelines.undoChange';

/** What the edit jobs (task 6) use. */
export interface DashboardInternals {
  detail(pipelineId: string): Promise<PipelineDetail>;
  /** The pipeline's checkpoints, with the repository ready. */
  checkpoints(pipelineId: string): Promise<Checkpoints>;
  /** Records a change the caller has committed with `commitPaths`, and tells the dashboard and the app. */
  recordChange(pipelineId: string, change: NewChange): Promise<PipelineChange>;
  /** Writes parameter values into `preferences.md`'s front matter (the body stays). Not committed. */
  writeParameterValues(pipelineId: string, values: InputValues): Promise<void>;
  /** One build of a folder's `dashboard/`, without the cache (a staged copy, for `dashboard_check`). */
  buildDashboard: typeof buildDashboard;
  builds: Builds;
  /** The edit job each pipeline shows (running, or the last one while it's fresh). Call `jobChanged` after a change. */
  jobs: Map<string, EditJob>;
  jobChanged(pipelineId: string): void;
  /** Pipelines with an edit job running: undoing a change waits for it. */
  editing: Set<string>;
}

export interface DashboardServiceOptions {
  compiler?: Compiler;
  classes?: ReadonlySet<string> | null;
}

export function createDashboardService(
  context: ServiceContext,
  options: DashboardServiceOptions = {},
): HandlerGroup<DashboardMethods> & { closeAll(): Promise<void> } {
  const { dataDir } = context;
  const changes = createChanges({ dataDir });
  const jobs = new Map<string, EditJob>();
  const builds = createBuilds({
    dataDir,
    emit: (info) => context.emit({ name: 'dashboards.changed', payload: info }),
    compiler: options.compiler,
    classes: options.classes ?? null,
    job: (pipelineId) => jobs.get(pipelineId) ?? null,
  });

  const detail = (pipelineId: string) => context.call('pipelines.get', { pipelineId });

  function emitPipelines(): void {
    context
      .call('pipelines.list', {})
      .then((pipelines) => context.emit({ name: 'pipelines.changed', payload: pipelines }))
      .catch((error: unknown) => console.error(`[orchestrator] Couldn't list the pipelines: ${(error as Error).message}`));
  }

  /** After a change or its undo: the dashboard fetches again, rebuilds, and the app sees the pipeline anew. */
  function changed(pipelineId: string, folder: string): void {
    sendFrame(context, pipelineId, { type: 'changed', what: 'changes' });
    sendFrame(context, pipelineId, { type: 'changed', what: 'parameters' });
    void builds.refresh(pipelineId, folder);
    emitPipelines();
  }

  const internals: DashboardInternals = {
    detail,
    async checkpoints(pipelineId) {
      const { folder } = await detail(pipelineId);
      const checkpoints = openCheckpoints({ dataDir, pipelineId, folder });
      await checkpoints.ensureRepo();
      return checkpoints;
    },
    async recordChange(pipelineId, change) {
      const { folder } = await detail(pipelineId);
      const recorded = await changes.record(pipelineId, change, await internals.checkpoints(pipelineId));
      changed(pipelineId, folder);
      return recorded;
    },
    async writeParameterValues(pipelineId, values) {
      writeParameterValues((await detail(pipelineId)).folder, values);
      sendFrame(context, pipelineId, { type: 'changed', what: 'parameters' });
    },
    buildDashboard,
    builds,
    jobs,
    jobChanged(pipelineId) {
      sendFrame(context, pipelineId, { type: 'job', job: jobs.get(pipelineId) ?? null });
      builds.emitInfo(pipelineId);
    },
    editing: new Set(),
  };

  // Dashboards in use rebuild when their pipeline changes (a chat agent may have edited dashboard/).
  const inUse = new Set<string>();
  const off = forwardFrameEvents(context, (pipelines) => {
    for (const pipeline of pipelines) if (inUse.has(pipeline.id)) void builds.refresh(pipeline.id, pipeline.folder);
  });

  return {
    'pipelines.create': () => notBuilt('pipelines.create'),
    'dashboards.change': () => notBuilt('dashboards.change'),
    'dashboards.stop': () => notBuilt('dashboards.stop'),
    'pipelines.setParameters': () => notBuilt('pipelines.setParameters'),

    async 'dashboards.get'({ pipelineId }) {
      const { folder } = await detail(pipelineId);
      inUse.add(pipelineId);
      return builds.get(pipelineId, folder);
    },
    async 'dashboards.bundle'({ pipelineId }) {
      const { folder } = await detail(pipelineId);
      inUse.add(pipelineId);
      return builds.bundle(pipelineId, folder);
    },
    async 'dashboards.filePath'({ pipelineId, path }) {
      return { path: existingPath((await detail(pipelineId)).folder, path) };
    },
    'dashboards.call': (request) =>
      dashboardCall({ context, filesChanged: (pipelineId) => sendFrame(context, pipelineId, { type: 'changed', what: 'files' }) }, request),
    async 'pipelines.parameters'({ pipelineId }) {
      const pipeline = await detail(pipelineId);
      return readParameters(pipeline.folder, pipeline.declares.parameters);
    },
    async 'pipelines.changes'({ pipelineId }) {
      await detail(pipelineId);
      return changes.list(pipelineId);
    },
    async 'pipelines.undoChange'({ pipelineId }) {
      if (internals.editing.has(pipelineId)) throw new Error('An edit is still being made to this pipeline. Wait for it to finish, or stop it.');
      const { folder } = await detail(pipelineId);
      const undone = await changes.undo(pipelineId, await internals.checkpoints(pipelineId));
      changed(pipelineId, folder);
      return undone;
    },
    async closeAll() {
      off();
      await builds.closeAll();
    },
  };
}
