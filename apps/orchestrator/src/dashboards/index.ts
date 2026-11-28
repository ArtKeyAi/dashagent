import type { ChangeAuthor, EditJob, PipelineChange, PipelineDetail } from '@dashagent/types';
import { listChanges, recordChange, undoChange, type NewChange } from '../changes';
import type { CallOrigin, ServiceContext } from '../context';
import type { DecideGate } from '../runs';
import type { HandlerGroup } from '../handlers';
import { openCheckpoints, type Checkpoints } from '../pipelines/checkpoints';
import { noteAppWrite } from '../pipelines/edit/app-writes';
import { createWriteBatch, DASHBOARD_WRITE_DELAY_MS } from '../pipelines/edit/batch';
import { createBuilds, type Builds, type Compiler } from './build';
import { dashboardCall } from './call';
import { createEdits } from './edits';
import { createFrames } from './events';
import { existingPath } from './files';
import { readParameters } from './parameters';
import { retireOldDashboards } from './retire';
import { createSecrets } from './secrets';
import { yieldSuggestions } from '../suggestions';
import { draftBundle } from '../suggestions/store';
import { ONLY_YOU_CONTEXT } from '../user-context';

/**
 * Dashboards, parameters, the changes API (M5 task 5; the history itself is `../changes`) and the edit jobs that make
 * changes (task 6, `edits/`). M6: a dashboard's own file writes are gathered into "Dashboard edits" changes.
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
  /** How long a dashboard's writes gather before they're committed as one change (tests shorten it). */
  writeDelayMs?: number;
  /** M6b: remove old-template dashboards once at start (default on; a test that drives the removal itself turns it off). */
  retireOnStart?: boolean;
}

/** A "Dashboard edits" change's summary: the paths, the first few by name. */
function writesSummary(paths: string[]): string {
  const shown = paths.slice(0, 3).join(', ');
  return `The dashboard changed ${shown}${paths.length > 3 ? ` and ${paths.length - 3} more files` : ''}`;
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

  // A dashboard's files.write and files.delete, committed as one change once its writes pause, or before an edit job
  // starts and when the app closes. Paths a run's checkpoint took meanwhile commit nothing, and make no change.
  const writes = createWriteBatch(async (pipelineId, paths) => {
    const checkpoints = await internals.checkpoints(pipelineId);
    const commit = await checkpoints.commitPaths(paths, 'Dashboard edits');
    if (!commit) return;
    await internals.recordChange(pipelineId, { kind: 'dashboardFiles', by: 'dashboard', summary: writesSummary(paths), request: null, commit });
  }, options.writeDelayMs ?? DASHBOARD_WRITE_DELAY_MS);
  /**
   * An edit job starts with the dashboard's writes recorded, so its own change holds only its edits. A suggestion job
   * working on the pipeline stops at once (M6b): yours never waits for it.
   */
  const startEdit = async (...args: Parameters<typeof edits.start>) => {
    yieldSuggestions(dataDir, args[1].pipelineId);
    await writes.flush(args[1].pipelineId);
    return edits.start(...args);
  };

  // Dashboards in use rebuild when their pipeline changes (a chat agent may have edited dashboard/).
  const inUse = new Set<string>();
  const off = frames.forward((pipelines) => {
    for (const pipeline of pipelines) if (inUse.has(pipeline.id)) void builds.refresh(pipeline.id, pipeline.folder);
  });

  // M6b (decision 2): once, at start, a dashboard still made from the old generic template is removed as one undoable
  // change. Deferred a tick, so every handler exists before it lists the pipelines.
  if (options.retireOnStart ?? true) setImmediate(() => void retireOldDashboards(context, internals));

  return {
    'pipelines.create': ({ pipelineId, agentId, tier, model }, origin?: CallOrigin) => startEdit('create', { pipelineId, agentId, tier, model, by: authorOf(origin) }),
    'dashboards.change': ({ pipelineId, request, agentId, tier, model }, origin?: CallOrigin) =>
      startEdit('dashboard', { pipelineId, request, agentId, tier, model, by: authorOf(origin) }),
    'pipelines.setParameters': ({ pipelineId, values, agentId, tier }, origin?: CallOrigin) =>
      startEdit('parameters', { pipelineId, values, agentId, tier, by: authorOf(origin) }),
    async 'dashboards.stop'({ pipelineId }) {
      await edits.stop(pipelineId);
      return {};
    },

    async 'dashboards.get'({ pipelineId }) {
      const { folder } = await detail(pipelineId);
      inUse.add(pipelineId);
      return builds.get(pipelineId, folder);
    },
    async 'dashboards.bundle'({ pipelineId, suggestionId }) {
      const { folder } = await detail(pipelineId);
      // M6b: a waiting suggestion's draft, built into its own folder.
      if (suggestionId) return draftBundle(dataDir, pipelineId, suggestionId);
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
            const relative = path.replaceAll('\\', '/');
            // The app's own write: the chat's after-turn sweep leaves it alone.
            noteAppWrite(pipelineId, [relative]);
            writes.add(pipelineId, relative);
            frames.send(pipelineId, { type: 'changed', what: 'files' });
            // pipeline.yaml may now differ from the pinned safety settings: the app reads them again and shows its card.
            if (relative.toLowerCase() === 'pipeline.yaml') emitPipelines();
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
    async 'pipelines.undoChange'({ pipelineId, changeId }, origin?: CallOrigin) {
      if (internals.editing.has(pipelineId)) throw new Error('An edit is still being made to this pipeline. Wait for it to finish, or stop it.');
      if (origin && (origin.by === 'dashboard' || origin.fromDashboard)) {
        // M6c: only you change context, so a dashboard (or a chat turn it started) can't undo a context change either.
        const changes = listChanges(dataDir, pipelineId);
        const target = changeId ? changes.find((item) => item.id === changeId) : changes.find((item) => !item.undone);
        if (target?.kind === 'context') throw new Error(ONLY_YOU_CONTEXT);
      }
      yieldSuggestions(dataDir, pipelineId);
      const { folder } = await detail(pipelineId);
      const undone = await undoChange(context, pipelineId, await internals.checkpoints(pipelineId), changeId, folder);
      // Your undo is the app's own write: a chat turn going on now doesn't sweep it.
      noteAppWrite(
        pipelineId,
        undone.files.map((file) => file.path),
      );
      changed(pipelineId, folder);
      return undone;
    },
    async closeAll() {
      off();
      await writes.flushAll();
      await edits.closeAll();
      await builds.closeAll();
    },
  };
}
