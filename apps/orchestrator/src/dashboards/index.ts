import type { ChangeAuthor, EditJob, PipelineChange, PipelineDetail } from '@dashagent/types';
import { listChanges, recordChange, undoChange, type NewChange } from '../changes';
import type { CallOrigin, ServiceContext } from '../context';
import type { DecideGate } from '../runs';
import type { HandlerGroup } from '../handlers';
import { openCheckpoints, type Checkpoints } from '../pipelines/checkpoints';
import { createBuilds, type Builds, type Compiler } from './build';
import { dashboardCall } from './call';
import { createEdits } from './edits';
import { createFrames } from './events';
import { existingPath } from './files';
import { readParameters } from './parameters';
import { createSecrets } from './secrets';

/**
 * Dashboards, parameters, the changes API (M5 task 5; the history itself is `../changes`) and the edit jobs that make
 * changes (task 6, `edits/`).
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

/** What the edit jobs use. */
export interface DashboardInternals {
  detail(pipelineId: string): Promise<PipelineDetail>;
  /** The pipeline's checkpoints, with the repository ready. */
  checkpoints(pipelineId: string): Promise<Checkpoints>;
  /** Records a change the caller has committed with `commitPaths`, and tells the dashboard and the app. */
  recordChange(pipelineId: string, change: NewChange): Promise<PipelineChange>;
  builds: Builds;
  /** The edit job each pipeline shows (running, or the last one while it's fresh). Call `jobChanged` after a change. */
  jobs: Map<string, EditJob>;
  jobChanged(pipelineId: string): void;
  /** Pipelines with an edit job running: undoing a change waits for it. */
  editing: Set<string>;
}

/** Who an edit job's change is by: you in the app, the chat, or a dashboard (its parameter form is your typing there). */
export function authorOf(origin: CallOrigin | undefined): ChangeAuthor {
  return origin?.by === 'chat' ? 'chat' : origin?.by === 'dashboard' ? 'dashboard' : 'you';
}

export interface DashboardServiceOptions {
  /** From the runs (wired in `service.ts`). */
  runs: { decide: DecideGate };
  compiler?: Compiler;
  classes?: ReadonlySet<string> | null;
}

export function createDashboardService(
  context: ServiceContext,
  options: DashboardServiceOptions,
): HandlerGroup<DashboardMethods> & { closeAll(): Promise<void> } {
  const { dataDir } = context;
  const jobs = new Map<string, EditJob>();
  const builds = createBuilds({
    dataDir,
    emit: (info) => context.emit({ name: 'dashboards.changed', payload: info }),
    compiler: options.compiler,
    classes: options.classes,
    job: (pipelineId) => jobs.get(pipelineId) ?? null,
  });

  const detail = (pipelineId: string) => context.call('pipelines.get', { pipelineId });
  const secrets = createSecrets(context);
  const frames = createFrames(context, secrets);

  function emitPipelines(): void {
    context
      .call('pipelines.list', {})
      .then((pipelines) => context.emit({ name: 'pipelines.changed', payload: pipelines }))
      .catch((error: unknown) => console.error(`[orchestrator] Couldn't list the pipelines: ${(error as Error).message}`));
  }

  /** After a change or its undo: the dashboard fetches again, rebuilds, and the app sees the pipeline anew. */
  function changed(pipelineId: string, folder: string): void {
    frames.send(pipelineId, { type: 'changed', what: 'changes' });
    frames.send(pipelineId, { type: 'changed', what: 'parameters' });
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
      const recorded = await recordChange(context, pipelineId, change, await internals.checkpoints(pipelineId));
      changed(pipelineId, folder);
      return recorded;
    },
    builds,
    jobs,
    jobChanged(pipelineId) {
      frames.send(pipelineId, { type: 'job', job: jobs.get(pipelineId) ?? null });
      builds.emitInfo(pipelineId);
    },
    editing: new Set(),
  };

  const edits = createEdits({ context, internals, compiler: options.compiler, classes: options.classes });

  // Dashboards in use rebuild when their pipeline changes (a chat agent may have edited dashboard/).
  const inUse = new Set<string>();
  const off = frames.forward((pipelines) => {
    for (const pipeline of pipelines) if (inUse.has(pipeline.id)) void builds.refresh(pipeline.id, pipeline.folder);
  });

  return {
    'pipelines.create': ({ pipelineId, agentId, tier }, origin?: CallOrigin) => edits.start('create', { pipelineId, agentId, tier, by: authorOf(origin) }),
    'dashboards.change': ({ pipelineId, request, agentId, tier }, origin?: CallOrigin) =>
      edits.start('dashboard', { pipelineId, request, agentId, tier, by: authorOf(origin) }),
    'pipelines.setParameters': ({ pipelineId, values, agentId, tier }, origin?: CallOrigin) =>
      edits.start('parameters', { pipelineId, values, agentId, tier, by: authorOf(origin) }),
    async 'dashboards.stop'({ pipelineId }) {
      await edits.stop(pipelineId);
      return {};
    },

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
      dashboardCall(
        {
          context,
          decide: options.runs.decide,
          secrets: (pipelineId) => secrets.forPipeline(pipelineId),
          filesChanged: (pipelineId, path) => {
            frames.send(pipelineId, { type: 'changed', what: 'files' });
            // pipeline.yaml may now differ from the pinned safety settings: the app reads them again and shows its card.
            if (path.replaceAll('\\', '/').toLowerCase() === 'pipeline.yaml') emitPipelines();
          },
        },
        request,
      ),
    async 'pipelines.parameters'({ pipelineId }) {
      const pipeline = await detail(pipelineId);
      return readParameters(pipeline.folder, pipeline.declares.parameters);
    },
    async 'pipelines.changes'({ pipelineId }) {
      await detail(pipelineId);
      return listChanges(dataDir, pipelineId);
    },
    async 'pipelines.undoChange'({ pipelineId, changeId }) {
      if (internals.editing.has(pipelineId)) throw new Error('An edit is still being made to this pipeline. Wait for it to finish, or stop it.');
      const { folder } = await detail(pipelineId);
      const undone = await undoChange(context, pipelineId, await internals.checkpoints(pipelineId), changeId);
      changed(pipelineId, folder);
      return undone;
    },
    async closeAll() {
      off();
      await edits.closeAll();
      await builds.closeAll();
    },
  };
}
