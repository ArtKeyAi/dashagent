import { existsSync, mkdirSync, realpathSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { defaultRunner, loadPipeline, MANIFEST_FILE, NO_DECLARES, type LoadResult } from '@dashagent/pipeline';
import type { PipelineDetail, PipelineSummary, PermissionMode, RunnerKind, AgentId } from '@dashagent/types';
import type { ServiceContext } from '../context';
import type { HandlerGroup } from '../handlers';
import { createRuns, problemText } from '../runs';
import { checkpointsGitDir, openCheckpoints } from './checkpoints';
import { missingSetup, readSetup } from './setup';
import { copyPipelineFolder, folderSlug, openPipelineStore, shortId, type PipelineEntry } from './store';

/** Pipelines and their runs (M3 task 4). */

export type PipelineMethods =
  | 'pipelines.list'
  | 'pipelines.get'
  | 'pipelines.add'
  | 'pipelines.remove'
  | 'pipelines.update'
  | 'runs.start'
  | 'runs.stop'
  | 'runs.resume'
  | 'runs.list'
  | 'runs.get'
  | 'runs.answer'
  | 'runs.decide'
  | 'runs.feedback'
  | 'runs.undo'
  | 'runs.estimate';

const samePath = (a: string, b: string) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);

async function load(folder: string): Promise<LoadResult> {
  if (!existsSync(folder)) {
    return { ok: false, name: basename(folder), problems: [{ file: '.', line: null, message: `The folder is missing: ${folder}` }] };
  }
  try {
    return await loadPipeline(folder);
  } catch (error) {
    return { ok: false, name: basename(folder), problems: [{ file: '.', line: null, message: (error as Error).message }] };
  }
}

export function createPipelineService(
  context: ServiceContext,
  now: () => number = Date.now,
): HandlerGroup<PipelineMethods> & { closeAll(): Promise<void> } {
  const { dataDir, pipelinesDir } = context;
  const store = openPipelineStore(dataDir);

  let emitting: Promise<void> = Promise.resolve();
  function emitPipelines(): void {
    emitting = emitting
      .then(async () => context.emit({ name: 'pipelines.changed', payload: await list() }))
      .catch((error: unknown) => console.error("[orchestrator] Couldn't send the pipelines:", error));
  }

  const runs = createRuns({
    context,
    entry: store.get,
    pipelineIds: () => store.list().map((item) => item.id),
    onStateChange: emitPipelines,
    now,
  });

  async function summary(item: PipelineEntry, loaded?: LoadResult): Promise<PipelineSummary> {
    const result = loaded ?? (await load(item.folder));
    const pipeline = result.ok ? result.pipeline : null;
    const last = runs.latest(item.id);
    const state = last?.status === 'running' || last?.status === 'waiting' || last?.status === 'failed' ? last.status : 'idle';
    return {
      id: item.id,
      name: pipeline?.name ?? (result.ok ? item.id : result.name),
      description: pipeline?.description ?? null,
      folder: item.folder,
      settings: {
        mode: item.settings.mode,
        runner: item.settings.runner ?? (pipeline ? defaultRunner(pipeline) : 'steps'),
        alwaysAsk: item.settings.alwaysAsk,
        agentId: item.settings.agentId,
      },
      state,
      lastRunAt: last?.startedAt ?? null,
      problems: result.ok ? [] : result.problems,
    };
  }

  async function detail(item: PipelineEntry): Promise<PipelineDetail> {
    const loaded = await load(item.folder);
    const pipeline = loaded.ok ? loaded.pipeline : null;
    const description = (agent: string) => pipeline?.agents.find((candidate) => candidate.name === agent)?.description ?? agent;
    return {
      ...(await summary(item, loaded)),
      declares: pipeline?.declares ?? NO_DECLARES,
      // Filled in by the import service (M4 task 8).
      source: null,
      needsSetup: pipeline
        ? missingSetup(pipeline.declares, readSetup(dataDir, item.id), context.settings.get().keys.map((key) => key.name)).length > 0
        : false,
      hasManifest: pipeline?.hasManifest ?? existsSync(join(item.folder, MANIFEST_FILE)),
      declaredRunner: pipeline?.declaredRunner ?? null,
      coordinator: pipeline?.coordinator ?? null,
      inputs: pipeline?.inputs ?? [],
      steps:
        pipeline?.steps.map((step) => ({
          id: step.id,
          agent: step.agent,
          title: description(step.agent),
          tier: step.tier,
          gate: step.gate,
          outputs: step.outputs,
          locks: step.locks,
        })) ?? [],
      agents: pipeline?.agents.map((agent) => ({ name: agent.name, description: agent.description })) ?? [],
    };
  }

  function list(): Promise<PipelineSummary[]> {
    return Promise.all(store.list().map((item) => summary(item)));
  }

  async function add({ path }: { path: string }): Promise<PipelineDetail> {
    const source = resolve(path);
    if (!existsSync(source) || !statSync(source).isDirectory()) throw new Error(`There is no folder at ${source}.`);
    const real = realpathSync.native(source);
    if (store.list().some((item) => samePath(item.folder, real))) throw new Error('This pipeline is already in the app.');
    const loaded = await loadPipeline(real);
    if (!loaded.ok) throw new Error(`This folder isn't a pipeline: ${problemText(loaded.problems)}`);

    mkdirSync(pipelinesDir, { recursive: true });
    const root = realpathSync.native(pipelinesDir);
    let folder = real;
    // A folder already in the pipelines folder (one removed earlier, say) is added where it is.
    if (!samePath(dirname(real), root)) {
      folder = join(root, folderSlug(loaded.pipeline.name, (slug) => existsSync(join(root, slug))));
      try {
        copyPipelineFolder(real, folder);
      } catch (error) {
        rmSync(folder, { recursive: true, force: true });
        throw new Error(`Couldn't copy the pipeline: ${(error as Error).message}`);
      }
    }

    const item: PipelineEntry = {
      id: shortId((id) => store.list().some((candidate) => candidate.id === id)),
      folder,
      settings: { mode: 'manual', runner: null, alwaysAsk: true, agentId: null },
      addedAt: now(),
    };
    try {
      await openCheckpoints({ dataDir, pipelineId: item.id, folder }).ensureRepo();
    } catch (error) {
      // Leave nothing behind: no half-made copy, no history without a pipeline.
      if (folder !== real) rmSync(folder, { recursive: true, force: true });
      rmSync(checkpointsGitDir(dataDir, item.id), { recursive: true, force: true });
      throw new Error(`Couldn't start the pipeline's history: ${(error as Error).message}`);
    }
    store.add(item);
    emitPipelines();
    return detail(item);
  }

  async function update(params: {
    pipelineId: string;
    mode?: PermissionMode;
    runner?: RunnerKind;
    alwaysAsk?: boolean;
    agentId?: AgentId | null;
  }): Promise<PipelineDetail> {
    const item = store.get(params.pipelineId);
    if (params.runner === 'steps') {
      const loaded = await load(item.folder);
      if (loaded.ok && loaded.pipeline.steps.length === 0) {
        throw new Error('This pipeline has no steps yet. Use "Optimize into steps" to write a pipeline.yaml first.');
      }
    }
    const change: Partial<PipelineEntry['settings']> = {};
    if (params.mode !== undefined) change.mode = params.mode;
    if (params.runner !== undefined) change.runner = params.runner;
    if (params.alwaysAsk !== undefined) change.alwaysAsk = params.alwaysAsk;
    if (params.agentId !== undefined) change.agentId = params.agentId;
    const next = store.update(params.pipelineId, change);
    emitPipelines();
    return detail(next);
  }

  return {
    'pipelines.list': list,
    'pipelines.get': ({ pipelineId }) => detail(store.get(pipelineId)),
    'pipelines.add': add,
    'pipelines.remove': ({ pipelineId }) => {
      store.get(pipelineId);
      if (runs.isActive(pipelineId)) throw new Error('A run of this pipeline is still going. Stop it first.');
      store.remove(pipelineId);
      emitPipelines();
      return {};
    },
    'pipelines.update': update,
    ...runs.handlers,
    closeAll: runs.closeAll,
  };
}
