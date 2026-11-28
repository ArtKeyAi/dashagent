import { existsSync, mkdirSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { checkInputs, defaultRunner, gateFor, loadPipeline, MANIFEST_FILE, NO_DECLARES, type DeclaredStep, type LoadResult, type Pipeline } from '@dashagent/pipeline';
import type { AgentId, InputValues, PermissionMode, PipelineDetail, PipelineSettings, PipelineSetup, PipelineSummary, RunInfo, RunnerKind, StepInfo, WorkflowInfo } from '@dashagent/types';
import type { CallOrigin, ServiceContext } from '../context';
import type { HandlerGroup } from '../handlers';
import { createRecords } from '../records';
import { createRuns, problemText, type DecideGate } from '../runs';
import { removeTree } from '../remove-tree';
import { checkpointsGitDir, openCheckpoints, type Checkpoints } from './checkpoints';
import { effectiveFor, pinSafety, safetyState } from './safety';
import { missingSetup, readSetup, saveSetup, setupState } from './setup';
import { pipelineSource, type SourceRecord } from './source';
import { copyPipelineFolder, folderSlug, openPipelineStore, shortId, type PipelineEntry } from './store';
import { stepRouting } from '../routing/work';

/** Pipelines and their runs (M3 task 4), with their onboarding setup (M4). */

export type PipelineMethods =
  | 'pipelines.list'
  | 'pipelines.get'
  | 'pipelines.add'
  | 'pipelines.remove'
  | 'pipelines.update'
  | 'pipelines.setup'
  | 'pipelines.setSetup'
  | 'runs.start'
  | 'runs.stop'
  | 'runs.resume'
  | 'runs.list'
  | 'runs.get'
  | 'runs.answer'
  | 'runs.decide'
  | 'runs.feedback'
  | 'runs.undo'
  | 'runs.estimate'
  | 'runs.task'
  | 'runs.script'
  | 'records.collections'
  | 'records.list'
  | 'records.get'
  | 'records.upsert'
  | 'records.delete'
  | 'records.history'
  | 'records.problems'
  | 'pipelines.safety'
  | 'pipelines.confirmSafety';

const samePath = (a: string, b: string) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);

/** M6: `enabled: false` on a step turned off; absent on one that runs. */
const offFlag = (step: DeclaredStep) => (step.enabled ? {} : { enabled: false });

/**
 * A step as the app shows it, on or off (M6). Its gate is the one that holds for its agent or script wherever it runs
 * (M5b D8).
 */
function stepInfo(pipeline: Pipeline, step: DeclaredStep): StepInfo {
  const target = step.script ? { kind: 'script' as const, ref: step.script.ref } : { kind: 'agent' as const, name: step.agent };
  const title = step.script
    ? (pipeline.scripts.find((script) => script.name === step.script?.ref)?.title ?? step.script.ref)
    : (pipeline.agents.find((agent) => agent.name === step.agent)?.description ?? step.agent);
  return {
    id: step.id,
    agent: step.agent,
    title,
    tier: step.tier,
    gate: gateFor(pipeline, target),
    outputs: step.outputs,
    locks: step.locks,
    script: step.script?.ref ?? null,
    ...offFlag(step),
    // M6b: the kind of work (declared or inferred) and the model hint, for the editor's model picker.
    ...(step.script ? {} : stepRouting(pipeline, step)),
  };
}

/** The workflows (M5b), `default` first, each with every step, turned off ones marked (M6). */
function workflowInfos(pipeline: Pipeline): WorkflowInfo[] {
  return pipeline.workflows.map((workflow) => ({
    id: workflow.id,
    title: workflow.title,
    description: workflow.description,
    kind: workflow.kind,
    inputs: workflow.inputs,
    steps: workflow.allSteps.map((step) => stepInfo(pipeline, step)),
    agents: workflow.agents,
    maxTurns: workflow.maxTurns,
    outputs: workflow.outputs,
    instructions: workflow.instructions,
    tier: workflow.tier,
  }));
}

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

/** What the import service needs from the pipelines: registering a pipeline it built, and its source record. */
export interface PipelineInternals {
  entry(pipelineId: string): PipelineEntry;
  /** Registers a folder already in the pipelines folder, after its first checkpoint; `source` records where it came from. */
  register(options: {
    folder: string;
    mode: PermissionMode;
    source: (pipelineId: string, checkpoints: Checkpoints) => Promise<SourceRecord>;
  }): Promise<PipelineEntry>;
  setSource(pipelineId: string, source: SourceRecord): void;
  setMode(pipelineId: string, mode: PermissionMode): void;
  /** True while a run of the pipeline is going or waiting. */
  isActive(pipelineId: string): boolean;
  /** Decides a gate, recording whether a dashboard did (M5 decision 5). */
  decide: DecideGate;
  /** M6: keeps a run's recorded outcome. */
  setOutcome(runId: string, values: Record<string, string | number | boolean | null>): Promise<RunInfo> | RunInfo;
  detail(pipelineId: string): Promise<PipelineDetail>;
}

export function createPipelineService(
  context: ServiceContext,
  now: () => number = Date.now,
): HandlerGroup<PipelineMethods> & { closeAll(): Promise<void>; internals: PipelineInternals } {
  const { dataDir, pipelinesDir } = context;
  const store = openPipelineStore(dataDir);

  let emitting: Promise<void> = Promise.resolve();
  function emitPipelines(): void {
    emitting = emitting
      .then(async () => context.emit({ name: 'pipelines.changed', payload: await list() }))
      .catch((error: unknown) => console.error("[orchestrator] Couldn't send the pipelines:", error));
  }

  const records = createRecords({ context, entry: store.get, now });
  const runs = createRuns({
    context,
    entry: store.get,
    pipelineIds: () => store.list().map((item) => item.id),
    records,
    onStateChange: emitPipelines,
    now,
  });

  async function summary(item: PipelineEntry, loaded?: LoadResult): Promise<PipelineSummary> {
    const result = loaded ?? (await load(item.folder));
    const pipeline = result.ok ? result.pipeline : null;
    const last = runs.latest(item.id);
    // M6: waiting when any run waits for you, not only the latest; otherwise where the latest run stands.
    const state = runs.waiting(item.id) ? 'waiting' : last?.status === 'running' || last?.status === 'failed' ? last.status : 'idle';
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
        ...(item.settings.models ? { models: item.settings.models } : {}),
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
      source: pipelineSource(item.source),
      needsSetup: pipeline
        ? missingSetup(pipeline.declares, readSetup(dataDir, item.id), context.settings.get().keys.map((key) => key.name)).length > 0
        : false,
      hasManifest: pipeline?.hasManifest ?? existsSync(join(item.folder, MANIFEST_FILE)),
      declaredRunner: pipeline?.declaredRunner ?? null,
      coordinator: pipeline?.coordinator ?? null,
      inputs: pipeline?.inputs ?? [],
      // Every top-level step, turned off ones marked (M6), as the default workflow lists them.
      steps:
        pipeline?.allSteps.map((step) => ({
          id: step.id,
          agent: step.agent,
          title: description(step.agent),
          tier: step.tier,
          gate: step.gate,
          outputs: step.outputs,
          locks: step.locks,
          ...offFlag(step),
        })) ?? [],
      agents: pipeline?.agents.map((agent) => ({ name: agent.name, description: agent.description, tier: agent.tier })) ?? [],
      workflows: pipeline ? workflowInfos(pipeline) : [],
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
        removeTree(folder);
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
      if (folder !== real) removeTree(folder);
      removeTree(checkpointsGitDir(dataDir, item.id));
      throw new Error(`Couldn't start the pipeline's history: ${(error as Error).message}`);
    }
    store.add(item);
    // Its safety settings as they are now are what the user added (M5b D10): later edits wait for their click.
    await pinSafety(dataDir, item.id, loaded.pipeline, now());
    emitPipelines();
    return detail(item);
  }

  async function loadOrThrow(pipelineId: string): Promise<Pipeline> {
    const result = await load(store.get(pipelineId).folder);
    if (!result.ok) throw new Error(`This pipeline doesn't load: ${problemText(result.problems)}`);
    return result.pipeline;
  }

  /** The changes to gates and reservations since they were pinned; they wait for the user's click (D10). */
  async function safety({ pipelineId }: { pipelineId: string }) {
    return safetyState(dataDir, pipelineId, await loadOrThrow(pipelineId));
  }

  /** The user's click in the app: the settings as they are now become the pinned ones. Never a chat tool or a dashboard call. */
  async function confirmSafety({ pipelineId }: { pipelineId: string }, origin?: CallOrigin) {
    if (origin && origin.by !== 'host') throw new Error('Confirm safety changes in the app.');
    const pipeline = await loadOrThrow(pipelineId);
    await pinSafety(dataDir, pipelineId, pipeline, now());
    emitPipelines();
    return safetyState(dataDir, pipelineId, pipeline);
  }

  async function update(params: {
    pipelineId: string;
    mode?: PermissionMode;
    runner?: RunnerKind;
    alwaysAsk?: boolean;
    agentId?: AgentId | null;
    models?: PipelineSettings['models'];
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
    if (params.models !== undefined) change.models = params.models;
    const next = store.update(params.pipelineId, change);
    emitPipelines();
    return detail(next);
  }

  const storedKeys = () => context.settings.get().keys.map((key) => key.name);

  async function setup({ pipelineId }: { pipelineId: string }): Promise<PipelineSetup> {
    const item = store.get(pipelineId);
    const loaded = await load(item.folder);
    return setupState(loaded.ok ? loaded.pipeline.declares : NO_DECLARES, readSetup(dataDir, pipelineId), storedKeys());
  }

  /** Saves the setup values (each checked like a run input) and which stored key each declared key uses. */
  async function setSetup(
    input: { pipelineId: string; values?: InputValues; keys?: Record<string, string | null>; mcp?: Record<string, string | null>; skip?: string[] },
    origin?: CallOrigin,
  ): Promise<PipelineSetup> {
    // Absent parts stay as saved. (The MCP links and skips are applied by the requirements work.)
    const saved = readSetup(dataDir, input.pipelineId);
    const params = { pipelineId: input.pipelineId, values: input.values ?? saved.values, keys: input.keys ?? {} };
    const item = store.get(params.pipelineId);
    const loaded = await load(item.folder);
    if (!loaded.ok) throw new Error(`This pipeline doesn't load: ${problemText(loaded.problems)}`);
    const { declares } = loaded.pipeline;
    const values: InputValues = {};
    const problems: string[] = [];
    for (const field of declares.setup) {
      const value = params.values[field.id];
      if (value === undefined || value === '') continue;
      // A required field may stay empty while the form is being filled in; the run checks it. Types are checked here.
      const checked = checkInputs([{ ...field, required: false, default: null }], { [field.id]: value });
      if (checked.ok) Object.assign(values, checked.values);
      else problems.push(...checked.problems.map((problem) => problem.message));
    }
    const unknown = Object.keys(params.values).filter((id) => !declares.setup.some((field) => field.id === id));
    if (unknown.length > 0) problems.push(`This pipeline has no setup field ${unknown.join(', ')}.`);
    const stored = storedKeys();
    const keys = { ...readSetup(dataDir, item.id).keys };
    for (const [name, bound] of Object.entries(params.keys)) {
      if (!declares.keys.some((key) => key.name === name)) problems.push(`${name} isn't a key this pipeline declares.`);
      else if (bound !== null && !stored.includes(bound)) problems.push(`There is no stored key named ${bound}. Store it first.`);
      else keys[name] = bound;
    }
    // Which saved key a declared key uses is the user's call: a dashboard, or a chat turn a dashboard started, can't change it.
    const current = readSetup(dataDir, item.id).keys;
    const relinked = Object.keys(params.keys).some((name) => (current[name] ?? null) !== (keys[name] ?? null));
    if (relinked && (origin?.by === 'dashboard' || origin?.fromDashboard)) {
      problems.push('Only you can link keys, from the app or in your own words in the chat.');
    }
    // A saved key linked to a reserved key can't also be linked to a key its owner doesn't reserve: its value would
    // reach the sessions the reservation keeps it from. Pinned reservations count until the user confirms a change.
    const reserved = (await effectiveFor(dataDir, item.id, loaded.pipeline)).reservedKeys;
    const byStored = new Map<string, string[]>();
    for (const [name, bound] of Object.entries(keys)) if (bound) byStored.set(bound, [...(byStored.get(bound) ?? []), name]);
    for (const [bound, names] of byStored) {
      const owners = new Set(names.map((name) => reserved.get(name) ?? 'none'));
      if (owners.size > 1) {
        const owned = names.find((name) => reserved.has(name))!;
        problems.push(`The saved key ${bound} is linked to ${owned}, which ${reserved.get(owned)!.replace(':', ' ')} reserves, so it can't also be linked to ${names.filter((name) => name !== owned).join(', ')}.`);
      }
    }
    if (problems.length > 0) throw new Error(problems.join(' '));
    saveSetup(dataDir, item.id, { ...readSetup(dataDir, item.id), version: 1, values, keys });
    emitPipelines();
    return setupState(declares, readSetup(dataDir, item.id), stored);
  }

  const internals: PipelineInternals = {
    entry: store.get,
    async register({ folder, mode, source }) {
      const id = shortId((candidate) => store.list().some((item) => item.id === candidate));
      const checkpoints = openCheckpoints({ dataDir, pipelineId: id, folder });
      try {
        await checkpoints.ensureRepo();
        const item: PipelineEntry = {
          id,
          folder,
          settings: { mode, runner: null, alwaysAsk: true, agentId: null },
          addedAt: now(),
          source: await source(id, checkpoints),
        };
        store.add(item);
        emitPipelines();
        return item;
      } catch (error) {
        removeTree(checkpointsGitDir(dataDir, id));
        throw error;
      }
    },
    setSource(pipelineId, source) {
      store.setSource(pipelineId, source);
      emitPipelines();
    },
    setMode(pipelineId, mode) {
      store.update(pipelineId, { mode });
      emitPipelines();
    },
    isActive: (pipelineId) => runs.isActive(pipelineId),
    decide: runs.decide,
    setOutcome: (runId, values) => runs.setOutcome(runId, values),
    detail: (pipelineId) => detail(store.get(pipelineId)),
  };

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
    'pipelines.setup': setup,
    'pipelines.setSetup': setSetup,
    'pipelines.safety': safety,
    'pipelines.confirmSafety': confirmSafety,
    ...runs.handlers,
    ...records.handlers,
    closeAll: runs.closeAll,
    internals,
  };
}
