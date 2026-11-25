import { checkInputs, defaultRunner, loadPipeline, ONE_STEP_ID, runFlags, type Pipeline, type RunRecord } from '@dashagent/pipeline';
import type { AgentId, FeedbackVerdict, InputValues, RequestAnswer, RunInfo, StepEstimate, Tier } from '@dashagent/types';
import type { ServiceContext } from '../context';
import { UndoConflictError } from '../pipelines/checkpoints';
import { missingSetup, readSetup } from '../pipelines/setup';
import { shortId, type PipelineEntry } from '../pipelines/store';
import { saveRun } from './files';
import { createHistory } from './history';
import { checkpointsOf, detectionOf, problemText, type Live, type RunKit } from './kit';
import { createLocks } from './locks';
import { launch } from './loop';
import { scriptCommand, scriptEnv, scriptFile } from './script';
import { createRunView } from './view';

export { problemText } from './kit';

/**
 * Runs (M3 "Runs"): the `runs.*` methods over the run loop. Steps mode runs each step as a fresh agent
 * process; coordinator mode runs one coordinator that runs the steps through the bridge's `run_step`.
 * The record on disk is the truth between restarts; while a run is live, its in-memory record is,
 * saved after each change.
 */

/** Bridge tools answer within this, then say "still waiting, call again" (agents cut calls off at 3 to 5 minutes). */
const TOOL_WAIT_MS = 120_000;

export interface RunsDeps {
  context: ServiceContext;
  entry(pipelineId: string): PipelineEntry;
  pipelineIds(): string[];
  /** A run started, waits, ended or was undone: the pipelines list shows that. */
  onStateChange(): void;
  now?: () => number;
  toolWaitMs?: number;
}

type DecideParams = { runId: string; stepId: string; decision: 'approve' | 'reject'; comment?: string };

/** What other services in the same orchestrator may ask the runs for beyond the API. */
export interface RunsInternals {
  decide(params: DecideParams, options: { byDashboard: boolean }): Promise<RunInfo>;
}

/**
 * Each orchestrator's runs, by its service context, so the dashboard service (which gets only the context) can record a
 * decision as the dashboard's without a parameter on the public API.
 */
export const runsInternals = new WeakMap<ServiceContext, RunsInternals>();

export function createRuns({ context, entry, pipelineIds, onStateChange, now = Date.now, toolWaitMs = TOOL_WAIT_MS }: RunsDeps) {
  const { dataDir, registry } = context;
  const history = createHistory({ dataDir, pipelineIds, now });
  const live = new Map<string, Live>();
  const undoing = new Set<string>();
  const view = createRunView({ context, entry, history, live });
  const { info } = view;

  const changed = (record: RunRecord, stateChange = false) => {
    saveRun(dataDir, record);
    view.emitRun(record);
    if (stateChange) onStateChange();
  };
  const finish: RunKit['finish'] = (record, status, error) => {
    Object.assign(record, { status, error, endedAt: now() });
    changed(record, true);
  };
  const kit: RunKit = { context, dataDir, now, entry, history, live, locks: createLocks(), toolWaitMs, emitRun: view.emitRun, changed, finish };

  async function pickAgent(item: PipelineEntry): Promise<AgentId> {
    let agentId = item.settings.agentId ?? registry.defaultAgent();
    if (!agentId) {
      await registry.list();
      agentId = registry.defaultAgent();
    }
    if (!agentId) throw new Error('No agent is ready. Install one and sign in on the Agents page.');
    await detectionOf(registry, agentId);
    const agent = registry.info(agentId);
    if (agent.auth.state === 'signedOut') throw new Error(`${agent.name} isn't signed in.`);
    return agentId;
  }

  function isActive(record: RunRecord): boolean {
    return record.status === 'running' || record.status === 'waiting' || live.has(record.id);
  }

  async function loadRunnable(item: PipelineEntry): Promise<Pipeline> {
    const loaded = await loadPipeline(item.folder);
    if (!loaded.ok) throw new Error(`This pipeline can't run: ${problemText(loaded.problems)}`);
    const stored = context.settings.get().keys.map((key) => key.name);
    const missing = missingSetup(loaded.pipeline.declares, readSetup(dataDir, item.id), stored);
    if (missing.length > 0) throw new Error(`Finish the pipeline's setup first: ${missing.join(', ')}.`);
    return loaded.pipeline;
  }

  /**
   * Creates the run's record and starts its loop. Synchronous, so two starts can't both pass the check: a pipeline
   * runs one run at a time (pipeline run, task or script), because each run gets one checkpoint commit.
   */
  function begin(item: PipelineEntry, fields: Pick<RunRecord, 'kind' | 'runner' | 'agentId' | 'inputs' | 'plan' | 'task' | 'script'>): RunRecord {
    const pipelineId = item.id;
    const runs = history.runsOf(pipelineId);
    const busy = [...runs.values()].find(isActive);
    if (busy) throw new Error(`Run ${busy.number} is still ${busy.status === 'waiting' ? 'waiting' : 'running'}. Stop it first.`);
    if (undoing.has(pipelineId)) throw new Error('The last run is being undone.');
    const previous = history.latest(pipelineId);
    const record: RunRecord = {
      version: 1,
      id: shortId((id) => runs.has(id)),
      pipelineId,
      number: (previous?.number ?? 0) + 1,
      status: 'running',
      mode: item.settings.mode,
      alwaysAsk: item.settings.alwaysAsk,
      startedAt: now(),
      endedAt: null,
      gates: [],
      feedback: [],
      checkpoints: { before: null, run: null, undo: null },
      error: null,
      ...fields,
    };
    runs.set(record.id, record);
    saveRun(dataDir, record);

    launch(kit, record, async (checkpoints) => {
      // A stopped or failed run gets its one commit now, so runs never mix.
      if (previous && !previous.checkpoints.run && (previous.status === 'stopped' || previous.status === 'failed')) {
        previous.checkpoints.run = await checkpoints.checkpoint(`Run ${previous.number}`);
        saveRun(dataDir, previous);
      }
      await checkpoints.checkpoint(`Changes before run ${record.number}`);
      record.checkpoints.before = await checkpoints.head();
      changed(record);
    });
    onStateChange();
    return record;
  }

  async function start({ pipelineId, inputs }: { pipelineId: string; inputs: InputValues }): Promise<RunInfo> {
    const item = entry(pipelineId);
    const pipeline = await loadRunnable(item);
    const runner = item.settings.runner ?? defaultRunner(pipeline);
    if (runner === 'steps' && pipeline.steps.length === 0) throw new Error('This pipeline has no steps. Run it with a coordinator.');
    const checked = checkInputs(pipeline.inputs, inputs);
    if (!checked.ok) throw new Error(checked.problems.map((problem) => problem.message).join(' '));
    const agentId = await pickAgent(item);
    const plan = runner === 'steps' ? pipeline.steps.map((step) => ({ id: step.id, agent: step.agent })) : [];
    const record = begin(item, { kind: 'pipeline', runner, agentId, inputs: checked.values, plan });
    return info(record, pipeline);
  }

  /** A one-off agent task with the pipeline's whole context, on its agent and mode: a run with one step (M5). */
  async function task(params: { pipelineId: string; title: string; prompt: string; tier?: Tier }): Promise<RunInfo> {
    const item = entry(params.pipelineId);
    const pipeline = await loadRunnable(item);
    const agentId = await pickAgent(item);
    const stepId = ONE_STEP_ID.task;
    const record = begin(item, {
      kind: 'task',
      runner: 'steps',
      agentId,
      inputs: {},
      plan: [{ id: stepId, agent: stepId }],
      task: { title: params.title.trim(), prompt: params.prompt, tier: params.tier ?? 'standard' },
      script: undefined,
    });
    return info(record, pipeline);
  }

  /** Runs a file under `scripts/` or `bin/` with the pipeline's keys and no agent: a run with one step (M5). */
  async function script(params: { pipelineId: string; path: string; args?: string[] }): Promise<RunInfo> {
    const item = entry(params.pipelineId);
    const pipeline = await loadRunnable(item);
    const file = scriptFile(item.folder, params.path);
    const args = params.args ?? [];
    // Refuses what the interpreter can't take (a batch file's unsafe arguments, a missing Python) before the run exists.
    scriptCommand(file, args, scriptEnv({ folder: item.folder, keys: {}, hasBin: pipeline.declares.hasBin }));
    // No agent runs, so none has to be signed in. The record still names one: the pipeline's, else the default.
    const agentId = item.settings.agentId ?? registry.defaultAgent() ?? 'claude';
    const stepId = ONE_STEP_ID.script;
    const record = begin(item, {
      kind: 'script',
      runner: 'steps',
      agentId,
      inputs: {},
      plan: [{ id: stepId, agent: stepId }],
      task: undefined,
      script: { path: params.path, args },
    });
    return info(record, pipeline);
  }

  async function stop({ runId }: { runId: string }): Promise<RunInfo> {
    const record = history.findRun(runId);
    const state = live.get(runId);
    if (state) {
      state.abort.abort();
      await state.done;
    } else if (record.status === 'running' || record.status === 'waiting') {
      finish(record, 'stopped', null);
    } else {
      throw new Error(`Run ${record.number} isn't running.`);
    }
    return info(record);
  }

  async function resume({ runId }: { runId: string }): Promise<RunInfo> {
    const record = history.findRun(runId);
    const { canResume } = runFlags(record, history.latest(record.pipelineId)?.id === record.id, live.has(runId));
    if (!canResume) throw new Error(`Run ${record.number} can't be resumed.`);
    // A step's gate that was rejected asks again. A coordinator's own approvals stay, so asking again gets the same answer.
    const gates = record.gates.filter((gate) => gate.state !== 'rejected' || gate.stepId.startsWith('approval-'));
    Object.assign(record, { status: 'running', error: null, endedAt: null, gates });
    changed(record, true);
    launch(kit, record);
    return info(record);
  }

  /** `byDashboard`: a dashboard decided it (M5 decision 5); only the dashboard service passes it, never the API. */
  async function decide(params: DecideParams, { byDashboard = false }: { byDashboard?: boolean } = {}): Promise<RunInfo> {
    const record = history.findRun(params.runId);
    const gate = record.gates.find((item) => item.stepId === params.stepId);
    if (!gate || gate.state !== 'pending') throw new Error("That step isn't waiting for approval.");
    const decision = params.decision === 'approve' ? 'approved' : 'rejected';
    Object.assign(gate, { state: decision, comment: params.comment?.trim() || null, decidedAt: now(), byDashboard });
    const reason = `Rejected at "${gate.spec.label ?? params.stepId}"${gate.comment ? `: ${gate.comment}` : ''}.`;

    const state = live.get(record.id);
    const waiter = state?.gates.get(params.stepId);
    if (waiter) {
      // Steps mode stops at a rejection; a coordinator hears it and goes on.
      if (decision === 'rejected' && record.runner === 'steps') record.error = reason;
      changed(record);
      waiter.decide(decision);
    } else if (record.status === 'waiting' && !state) {
      // Nothing is live after a restart: approving starts the loop again; rejecting stops the run.
      if (decision === 'approved') {
        record.status = 'running';
        changed(record, true);
        launch(kit, record);
      } else {
        finish(record, 'stopped', reason);
      }
    } else {
      changed(record);
    }
    return info(record);
  }

  async function answer({ runId, requestId, answer: reply }: { runId: string; requestId: string; answer: RequestAnswer }) {
    const record = history.findRun(runId);
    const state = live.get(runId);
    const open = state?.requests.find(({ request }) => request.requestId === requestId);
    if (!state || !open) throw new Error('That request is no longer open.');
    await open.session.answer(open.agentRequestId, reply);
    state.requests = state.requests.filter((entry) => entry !== open);
    view.emitRun(record);
    return {};
  }

  async function feedback({ runId, verdict, comment }: { runId: string; verdict: FeedbackVerdict; comment: string | null }) {
    const record = history.findRun(runId);
    record.feedback = [...record.feedback, { verdict, comment: comment?.trim() || null, at: now() }];
    changed(record);
    return info(record);
  }

  async function undo({ pipelineId }: { pipelineId: string }): Promise<RunInfo> {
    const item = entry(pipelineId);
    const record = history.latest(pipelineId);
    if (!record) throw new Error('This pipeline has no runs to undo.');
    if (record.status === 'undone') throw new Error(`Run ${record.number} is already undone.`);
    if (isActive(record)) throw new Error(`Run ${record.number} is still going. Stop it first.`);
    if (undoing.has(pipelineId)) throw new Error('The last run is already being undone.');
    undoing.add(pipelineId);
    try {
      const checkpoints = checkpointsOf(dataDir, item);
      await checkpoints.ensureRepo();
      if (!record.checkpoints.run && record.status !== 'completed') {
        record.checkpoints.run = await checkpoints.checkpoint(`Run ${record.number}`);
      }
      if (record.checkpoints.run) {
        try {
          record.checkpoints.undo = await checkpoints.undo(record.checkpoints.run, `Undo run ${record.number}`);
        } catch (error) {
          if (!(error instanceof UndoConflictError)) throw error;
          saveRun(dataDir, record);
          throw new Error(`Can't undo run ${record.number}: ${error.files.join(', ') || 'some files'} changed since, in ways that clash with the run's changes.`);
        }
      }
      record.status = 'undone';
      changed(record, true);
      return await info(record);
    } finally {
      undoing.delete(pipelineId);
    }
  }

  async function list({ pipelineId }: { pipelineId: string }): Promise<RunInfo[]> {
    const pipeline = await view.pipelineOf(pipelineId);
    const runs = [...history.runsOf(pipelineId).values()].sort((a, b) => b.number - a.number);
    return Promise.all(runs.map((record) => info(record, pipeline)));
  }

  async function estimate({ pipelineId }: { pipelineId: string }): Promise<StepEstimate[]> {
    const item = entry(pipelineId);
    const loaded = await loadPipeline(item.folder);
    if (!loaded.ok) throw new Error(`This pipeline can't run: ${problemText(loaded.problems)}`);
    const agentId = item.settings.agentId ?? registry.defaultAgent();
    return loaded.pipeline.steps.map((step) => ({
      stepId: step.id,
      estimate: view.estimateFor(loaded.pipeline, pipelineId, step.id, agentId),
      price: step.gate?.cost ?? null,
    }));
  }

  runsInternals.set(context, { decide });

  return {
    latest: history.latest,
    isActive: (pipelineId: string) => [...history.runsOf(pipelineId).values()].some(isActive),
    handlers: {
      'runs.start': start,
      'runs.stop': stop,
      'runs.resume': resume,
      'runs.list': list,
      'runs.get': ({ runId }: { runId: string }) => info(history.findRun(runId)),
      'runs.answer': answer,
      'runs.decide': (params: DecideParams) => decide(params),
      'runs.feedback': feedback,
      'runs.undo': undo,
      'runs.estimate': estimate,
      'runs.task': task,
      'runs.script': script,
    },
    /** Ends every agent the runs started, for shutdown. Records stay as they are; startup labels them. */
    async closeAll(): Promise<void> {
      const states = [...live.values()];
      for (const state of states) {
        state.closing = true;
        state.abort.abort();
      }
      await Promise.all(states.map((state) => state.done));
      await view.settled();
    },
  };
}

export type Runs = ReturnType<typeof createRuns>;
