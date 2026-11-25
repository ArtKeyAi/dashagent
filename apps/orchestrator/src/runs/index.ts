import { existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import type { AgentSession, Detection, McpLaunch } from '@dashagent/agents';
import {
  checkInputs,
  coordinatorPrompt,
  defaultRunner,
  estimateStep,
  firstMissing,
  gateCheck,
  loadPipeline,
  parseResultLine,
  runFlags,
  runOutputs,
  runStatus,
  runSteps,
  stepPrompt,
  stepVersion,
  sumUsage,
  type GateRecord,
  type Pipeline,
  type PipelineStep,
  type RunRecord,
  type StepResult,
  type UsageSample,
} from '@dashagent/pipeline';
import type {
  AgentEvent,
  AgentId,
  CostEstimate,
  FeedbackVerdict,
  InputValues,
  PipelineProblem,
  RequestAnswer,
  RunInfo,
  RunRequest,
  StepEstimate,
  Tier,
} from '@dashagent/types';
import { allowBridgeTools, isBridgeTool } from '../bridge';
import type { ServiceContext } from '../context';
import { openCheckpoints, UndoConflictError, type ChangedFile, type Checkpoints } from '../pipelines/checkpoints';
import { shortId, type PipelineEntry } from '../pipelines/store';
import { coordinatorTools, type GateDecision, type StepOutcome } from './coordinator';
import { readResults, readRuns, readSamples, removeResult, sample, saveResult, saveRun } from './files';
import { createLocks } from './locks';

/**
 * Runs (M3 "Runs"). Steps mode runs each step as a fresh agent process; coordinator mode runs one
 * coordinator that runs the steps through the bridge's `run_step`. The record on disk is the truth
 * between restarts; while a run is live, its in-memory record is, saved after each change.
 */

/** Bridge tools answer within this, then say "still waiting, call again" (agents cut calls off at 3 to 5 minutes). */
const TOOL_WAIT_MS = 120_000;

interface Live {
  abort: AbortController;
  /** The step being worked on (steps run one at a time). */
  step: { stepId: string; startedAt: number | null; waitingFor: string | null } | null;
  /** Open requests from the step's agent or the coordinator, and the session that asked each one. */
  requests: Array<{ request: RunRequest; session: AgentSession }>;
  /** Gates the run waits at, by step id. */
  gates: Map<string, { promise: Promise<GateDecision>; decide: (decision: GateDecision) => void }>;
  /** Coordinator mode: steps going in the background, and the queue that runs them one at a time. */
  steps: Map<string, Promise<StepOutcome>>;
  queue: Promise<unknown>;
  /** Shutdown: leave the record as it is, for startup to label. */
  closing: boolean;
  done: Promise<void>;
}

interface Turn {
  text: string;
  reportedModel: string | null;
  usage: { inputTokens: number | null; outputTokens: number | null; costUsd: number | null };
  turnEnd: Extract<AgentEvent, { type: 'turnEnd' }> | null;
  failure: string | null;
}

export interface RunsDeps {
  context: ServiceContext;
  entry(pipelineId: string): PipelineEntry;
  pipelineIds(): string[];
  /** A run started, waits, ended or was undone: the pipelines list shows that. */
  onStateChange(): void;
  now?: () => number;
  toolWaitMs?: number;
}

export function problemText(problems: PipelineProblem[]): string {
  return problems.map((problem) => `${problem.file}${problem.line ? `:${problem.line}` : ''}: ${problem.message}`).join(' ');
}

const add = (total: number | null, value: number | null) => (value === null ? total : (total ?? 0) + value);

export function createRuns({ context, entry, pipelineIds, onStateChange, now = Date.now, toolWaitMs = TOOL_WAIT_MS }: RunsDeps) {
  const { dataDir, registry, activity } = context;
  const records = new Map<string, Map<string, RunRecord>>();
  const results = new Map<string, Map<string, StepResult>>();
  const live = new Map<string, Live>();
  const undoing = new Set<string>();
  const locks = createLocks();
  const changedCache = new Map<string, ChangedFile[]>();
  const emits = new Map<string, Promise<void>>();
  let samples: UsageSample[] | null = null;

  // ---- records -------------------------------------------------------------------------------

  /** A pipeline's runs, read once. A run left `running` by an app that closed is stopped now. */
  function runsOf(pipelineId: string): Map<string, RunRecord> {
    let runs = records.get(pipelineId);
    if (!runs) {
      runs = new Map();
      for (const record of readRuns(dataDir, pipelineId)) {
        if (record.status === 'running') {
          Object.assign(record, { status: 'stopped', error: 'The app closed during this run.', endedAt: record.endedAt ?? now() });
          saveRun(dataDir, record);
        }
        runs.set(record.id, record);
      }
      records.set(pipelineId, runs);
    }
    return runs;
  }

  function latest(pipelineId: string): RunRecord | null {
    let found: RunRecord | null = null;
    for (const record of runsOf(pipelineId).values()) if (!found || record.number > found.number) found = record;
    return found;
  }

  function findRun(runId: string): RunRecord {
    for (const pipelineId of pipelineIds()) {
      const record = runsOf(pipelineId).get(runId);
      if (record) return record;
    }
    throw new Error('That run is no longer in the app.');
  }

  function resultsOf(record: RunRecord): Map<string, StepResult> {
    let found = results.get(record.id);
    if (!found) {
      found = readResults(dataDir, record.pipelineId, record.id);
      results.set(record.id, found);
    }
    return found;
  }

  function allSamples(): UsageSample[] {
    samples ??= readSamples(dataDir);
    return samples;
  }

  function checkpointsOf(item: PipelineEntry): Checkpoints {
    return openCheckpoints({ dataDir, pipelineId: item.id, folder: item.folder });
  }

  async function pipelineOf(pipelineId: string): Promise<Pipeline | null> {
    try {
      const loaded = await loadPipeline(entry(pipelineId).folder);
      return loaded.ok ? loaded.pipeline : null;
    } catch {
      return null;
    }
  }

  function tierModel(agentId: AgentId, tier: Tier): string | null {
    try {
      return registry.tiers(agentId)?.[tier] ?? null;
    } catch {
      return null;
    }
  }

  async function detectionOf(agentId: AgentId): Promise<Detection> {
    const detection = registry.detection(agentId) ?? (await registry.rescan(agentId), registry.detection(agentId));
    if (!detection?.installed) throw new Error(`${registry.info(agentId).name} isn't installed.`);
    return detection;
  }

  // ---- what the app sees ---------------------------------------------------------------------

  function estimateFor(pipeline: Pipeline | null, pipelineId: string, stepId: string, agentId: AgentId | null): CostEstimate {
    const none: CostEstimate = { basis: 'none', runs: 0, costUsd: null, tokens: null, durationMs: null };
    const step = pipeline?.steps.find((item) => item.id === stepId);
    const agent = pipeline?.agents.find((item) => item.name === step?.agent);
    if (!pipeline || !step || !agent || !agentId) return none;
    const model = tierModel(agentId, step.tier);
    const version = stepVersion({ pipeline, step, agent, agentId, model });
    return estimateStep(allSamples(), { pipelineId, stepId, stepVersion: version, agentId, model });
  }

  /** Files the run changed: from its commit, or from the folder while it has none yet. */
  async function changedFiles(record: RunRecord, checkpoints: Checkpoints): Promise<ChangedFile[]> {
    const { before, run } = record.checkpoints;
    if (!before) return [];
    try {
      if (run) {
        const key = `${before}..${run}`;
        if (!changedCache.has(key)) changedCache.set(key, await checkpoints.changedFiles(before, run));
        return changedCache.get(key) ?? [];
      }
      // Completed or undone with no commit: the run changed nothing.
      if (record.status === 'completed' || record.status === 'undone') return [];
      return await checkpoints.pendingChanges(before);
    } catch {
      return [];
    }
  }

  async function info(record: RunRecord, loaded?: Pipeline | null): Promise<RunInfo> {
    const pipeline = loaded === undefined ? await pipelineOf(record.pipelineId) : loaded;
    const state = live.get(record.id) ?? null;
    const done = resultsOf(record);
    let item: PipelineEntry | null = null;
    try {
      item = entry(record.pipelineId);
    } catch {
      item = null;
    }

    const view = state
      ? {
          stepId: state.step?.stepId ?? null,
          stepStartedAt: state.step?.startedAt ?? null,
          waitingFor: state.step?.waitingFor ?? null,
          requests: state.requests.map(({ request }) => request),
        }
      : null;
    const declared = record.plan.flatMap((step) =>
      record.runner === 'steps'
        ? (pipeline?.steps.find((candidate) => candidate.id === step.id)?.outputs ?? [])
        : (done.get(step.id)?.outputs ?? []),
    );
    const changed = item ? await changedFiles(record, checkpointsOf(item)) : [];
    const folder = item?.folder ?? null;

    return {
      id: record.id,
      pipelineId: record.pipelineId,
      number: record.number,
      status: runStatus(record, view),
      runner: record.runner,
      agentId: record.agentId,
      mode: record.mode,
      inputs: record.inputs,
      startedAt: record.startedAt,
      endedAt: record.endedAt,
      steps: runSteps(record, done, view, (agent) => pipeline?.agents.find((candidate) => candidate.name === agent)?.description ?? agent),
      gates: record.gates.map((gate) => ({ ...gate, estimate: estimateFor(pipeline, record.pipelineId, gate.stepId, record.agentId) })),
      requests: view?.requests ?? [],
      usage: sumUsage(done.values()),
      outputs: runOutputs(declared, changed, (path) => folder !== null && existsSync(join(folder, path))),
      feedback: record.feedback,
      error: record.error,
      ...runFlags(record, latest(record.pipelineId)?.id === record.id, state !== null),
    };
  }

  /** Sends the run's state, in order: building it can wait on git. */
  function emitRun(record: RunRecord): void {
    const next = (emits.get(record.id) ?? Promise.resolve())
      .then(async () => {
        const run = await info(record);
        context.emit({ name: 'runs.event', payload: { runId: record.id, pipelineId: record.pipelineId, event: { type: 'run', run } } });
      })
      .catch((error: unknown) => console.error(`[orchestrator] Couldn't send run ${record.id}:`, error));
    emits.set(record.id, next);
  }

  function changed(record: RunRecord, stateChange = false): void {
    saveRun(dataDir, record);
    emitRun(record);
    if (stateChange) onStateChange();
  }

  function finish(record: RunRecord, status: 'completed' | 'failed' | 'stopped', error: string | null): void {
    Object.assign(record, { status, error, endedAt: now() });
    changed(record, true);
  }

  // ---- the run loop --------------------------------------------------------------------------

  /** Starts the loop for a run, unless it's already live. */
  function launch(record: RunRecord, prepare?: (checkpoints: Checkpoints) => Promise<void>): void {
    if (live.has(record.id)) return;
    const state: Live = {
      abort: new AbortController(),
      step: null,
      requests: [],
      gates: new Map(),
      steps: new Map(),
      queue: Promise.resolve(),
      closing: false,
      done: Promise.resolve(),
    };
    live.set(record.id, state);
    state.done = drive(record, state, prepare)
      .catch((error: unknown) => {
        if (!state.closing) finish(record, 'failed', (error as Error).message);
      })
      .finally(() => {
        live.delete(record.id);
        if (!state.closing) emitRun(record);
      });
  }

  async function drive(record: RunRecord, state: Live, prepare?: (checkpoints: Checkpoints) => Promise<void>): Promise<void> {
    const item = entry(record.pipelineId);
    const checkpoints = checkpointsOf(item);
    await checkpoints.ensureRepo();
    if (prepare) await prepare(checkpoints);

    const loaded = await loadPipeline(item.folder);
    if (!loaded.ok) return finish(record, 'failed', problemText(loaded.problems));
    const pipeline = loaded.pipeline;

    const outcome = record.runner === 'steps' ? await driveSteps(record, state, pipeline, item) : await driveCoordinator(record, state, pipeline, item);
    if (outcome === 'stopped') {
      // On shutdown the record stays as it is: a gate wait survives, a running step becomes "stopped" at startup.
      if (!state.closing) finish(record, 'stopped', null);
    } else if (outcome === 'rejected') {
      finish(record, 'stopped', record.error);
    } else if (outcome.ok) {
      record.checkpoints.run = await checkpoints.checkpoint(`Run ${record.number}`);
      finish(record, 'completed', null);
    } else {
      finish(record, 'failed', outcome.error);
    }
  }

  type RunOutcome = 'stopped' | 'rejected' | { ok: boolean; error: string | null };

  async function driveSteps(record: RunRecord, state: Live, pipeline: Pipeline, item: PipelineEntry): Promise<RunOutcome> {
    // Steps mode follows the pipeline as it is now, so a resumed run picks up edits.
    record.plan = pipeline.steps.map((step) => ({ id: step.id, agent: step.agent }));
    changed(record);
    for (;;) {
      if (state.abort.signal.aborted) return 'stopped';
      const index = firstMissing(record.plan, resultsOf(record));
      if (index === -1) return { ok: true, error: null };
      const step = pipeline.steps.find((candidate) => candidate.id === record.plan[index]?.id);
      if (!step) throw new Error(`Step ${record.plan[index]?.id} isn't in the pipeline any more.`);
      const outcome = await runStep({ record, state, pipeline, item, step, position: { index: index + 1, total: record.plan.length } });
      if (outcome === 'stopped' || outcome === 'rejected') return outcome;
      if (!outcome.result.ok) return { ok: false, error: outcome.result.error };
    }
  }

  async function driveCoordinator(record: RunRecord, state: Live, pipeline: Pipeline, item: PipelineEntry): Promise<RunOutcome> {
    const { signal } = state.abort;
    const { agentId } = record;
    const detection = await detectionOf(agentId);
    const lead = pipeline.agents.find((agent) => agent.name === pipeline.coordinator);
    const tools = coordinatorTools({
      pipeline,
      record,
      results: () => resultsOf(record),
      inFlight: (stepId) => state.steps.get(stepId),
      startStep(step, instructions) {
        if (!record.plan.some((planned) => planned.id === step.id)) {
          record.plan.push({ id: step.id, agent: step.agent });
          changed(record);
        }
        const run = state.queue.then(() => runStep({ record, state, pipeline, item, step, position: null, extra: instructions }));
        state.queue = run.catch(() => {});
        state.steps.set(step.id, run);
        void run.catch(() => {}).finally(() => state.steps.delete(step.id));
        return run;
      },
      waitForGate: (stepId) => waitForGate(record, state, stepId),
      addGate(gate: GateRecord) {
        record.gates.push(gate);
        changed(record);
      },
      atGate: (stepId) => state.gates.has(stepId),
      waitMs: toolWaitMs,
    });

    const access = (await context.bridge()).open({ label: `run:${record.id}`, tools });
    try {
      const turn = await runSession({
        record,
        state,
        stepId: 'coordinator',
        agentId,
        detection,
        folder: item.folder,
        model: tierModel(agentId, lead?.tier ?? 'standard'),
        mcpServers: [access.launch],
        prompt: coordinatorPrompt({
          pipeline,
          inputs: record.inputs,
          fields: pipeline.inputs,
          done: record.plan.flatMap((planned) => {
            const result = resultsOf(record).get(planned.id);
            return result?.ok ? [{ id: planned.id, ok: true, summary: result.summary, outputs: result.outputs }] : [];
          }),
        }),
        label: `${pipeline.name} · coordinator`,
        kind: 'coordinator',
        isOwnTool: (toolName) => isBridgeTool(agentId, toolName, tools),
        onSession: (session) => allowBridgeTools(session, tools),
      });
      // The coordinator may have stopped waiting on a step; the run ends when its steps do.
      await Promise.allSettled([...state.steps.values()]);
      if (signal.aborted) return 'stopped';
      return { ok: turnError(turn) === null, error: turnError(turn) };
    } finally {
      access.close();
    }
  }

  /** Why a turn didn't succeed, or null when it ended with `RESULT: ok`. */
  function turnError(turn: Turn): string | null {
    if (turn.failure) return turn.failure;
    if (turn.turnEnd?.status !== 'completed') return turn.turnEnd?.error ?? 'The agent stopped before it finished.';
    const parsed = parseResultLine(turn.text);
    if (!parsed) return "The agent didn't end with a RESULT line.";
    return parsed.ok ? null : parsed.summary || 'The agent reported that it failed.';
  }

  /** Waits at a gate while the run is live; a second wait on the same gate shares the first. Stop counts as "stopped". */
  function waitForGate(record: RunRecord, state: Live, stepId: string): Promise<GateDecision> {
    const existing = state.gates.get(stepId);
    if (existing) return existing.promise;
    const { signal } = state.abort;
    let resolve!: (decision: GateDecision) => void;
    const promise = new Promise<GateDecision>((done) => (resolve = done));
    const onAbort = () => decide('stopped');
    const decide = (decision: GateDecision) => {
      if (!state.gates.has(stepId)) return;
      state.gates.delete(stepId);
      signal.removeEventListener('abort', onAbort);
      resolve(decision);
      if (decision !== 'stopped') syncWaiting(record, state);
    };
    state.gates.set(stepId, { promise, decide });
    syncWaiting(record, state);
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
    return promise;
  }

  /** A live run is `waiting` while any gate waits, else `running`. */
  function syncWaiting(record: RunRecord, state: Live): void {
    const next = state.gates.size > 0 ? 'waiting' : 'running';
    if (record.status === next || (record.status !== 'running' && record.status !== 'waiting')) return;
    record.status = next;
    changed(record, true);
  }

  /** One step: its gate, its locks, a fresh agent, and its result file. */
  async function runStep(options: {
    record: RunRecord;
    state: Live;
    pipeline: Pipeline;
    item: PipelineEntry;
    step: PipelineStep;
    position: { index: number; total: number } | null;
    extra?: string | null;
  }): Promise<StepOutcome> {
    const { record, state, pipeline, item, step, position, extra } = options;
    const { signal } = state.abort;
    if (signal.aborted) return 'stopped';

    const gate = gateCheck(step.id, step.gate, record.alwaysAsk, record.gates);
    if (gate === 'rejected') return 'rejected';
    if (gate === 'pending' && step.gate) {
      if (!record.gates.some((candidate) => candidate.stepId === step.id)) {
        record.gates.push({ stepId: step.id, spec: step.gate, state: 'pending', comment: null, decidedAt: null });
      }
      const decision = await waitForGate(record, state, step.id);
      if (decision !== 'approved') return decision;
    }

    let release = () => {};
    if (step.locks.length > 0) {
      state.step = { stepId: step.id, startedAt: null, waitingFor: null };
      try {
        release = await locks.acquire(step.locks, pipeline.name, signal, (text) => {
          if (state.step) state.step.waitingFor = text;
          emitRun(record);
        });
      } catch (error) {
        if (signal.aborted) return 'stopped';
        throw error;
      }
    }

    try {
      if (signal.aborted) return 'stopped';
      const agentFile = pipeline.agents.find((agent) => agent.name === step.agent);
      if (!agentFile) throw new Error(`There is no agents/${step.agent}.md.`);
      const { agentId } = record;
      const detection = await detectionOf(agentId);
      const model = tierModel(agentId, step.tier);

      // A rerun starts clean: a killed step leaves no result, so "first missing" stays exact.
      removeResult(dataDir, record.pipelineId, record.id, step.id);
      resultsOf(record).delete(step.id);
      const startedAt = now();
      state.step = { stepId: step.id, startedAt, waitingFor: null };
      emitRun(record);

      const done = resultsOf(record);
      const at = record.plan.findIndex((planned) => planned.id === step.id);
      const turn = await runSession({
        record,
        state,
        stepId: step.id,
        agentId,
        detection,
        folder: item.folder,
        model,
        prompt: stepPrompt({
          pipeline,
          runner: record.runner,
          step,
          agent: agentFile,
          position,
          inputs: record.inputs,
          fields: pipeline.inputs,
          extra,
          earlier: record.plan.slice(0, at === -1 ? record.plan.length : at).flatMap((planned) => {
            const result = done.get(planned.id);
            return result ? [{ id: planned.id, ok: result.ok, summary: result.summary, outputs: result.outputs }] : [];
          }),
        }),
        label: `${pipeline.name} · ${step.id}`,
        kind: 'step',
      });
      if (signal.aborted) return 'stopped';

      const endedAt = now();
      const missing = step.outputs.filter((path) => !existsSync(join(item.folder, path)));
      const error =
        turnError(turn) ?? (missing.length > 0 ? `Missing ${missing.length === 1 ? 'output' : 'outputs'}: ${missing.join(', ')}.` : null);
      const result: StepResult = {
        version: 1,
        stepId: step.id,
        agent: step.agent,
        ok: error === null,
        summary: parseResultLine(turn.text)?.summary || null,
        error,
        outputs: step.outputs.filter((path) => !missing.includes(path)),
        usage: { ...turn.usage, durationMs: endedAt - startedAt },
        agentId,
        // The tier's model, so estimates match it; what the agent reported when no tier is set.
        model: model ?? turn.reportedModel,
        stepVersion: stepVersion({ pipeline, step, agent: agentFile, agentId, model }),
        startedAt,
        endedAt,
      };
      saveResult(dataDir, record.pipelineId, record.id, result);
      resultsOf(record).set(step.id, result);
      // Once loaded, the samples stay current here; before that, the next load reads this file.
      if (result.ok) samples?.push(sample(record.pipelineId, result));
      return { result };
    } finally {
      release();
      state.step = null;
      emitRun(record);
    }
  }

  /** One turn of a fresh agent: streams its events, turns its requests into the run's, and closes it. */
  async function runSession(options: {
    record: RunRecord;
    state: Live;
    stepId: string;
    agentId: AgentId;
    detection: Detection;
    folder: string;
    model: string | null;
    prompt: string;
    label: string;
    kind: 'step' | 'coordinator';
    mcpServers?: McpLaunch[];
    /** The bridge's own tools: their permission prompts are answered elsewhere, never shown. */
    isOwnTool?: (toolName: string) => boolean;
    onSession?: (session: AgentSession) => () => void;
  }): Promise<Turn> {
    const { record, state, stepId, agentId, detection, folder, model, prompt, label, kind, mcpServers, isOwnTool, onSession } = options;
    const { signal } = state.abort;
    const turn: Turn = { text: '', reportedModel: null, usage: { inputTokens: null, outputTokens: null, costUsd: null }, turnEnd: null, failure: null };

    const session = await registry.adapter(agentId).start(detection, {
      cwd: realpathSync.native(folder),
      mode: record.mode,
      model,
      persist: false,
      ...(mcpServers ? { mcpServers } : {}),
    });
    const working = activity.start({ kind, agentId, pipelineId: record.pipelineId, label });
    const closeOnStop = () => void session.close().catch(() => {});
    signal.addEventListener('abort', closeOnStop, { once: true });
    let exited!: () => void;
    const exit = new Promise<void>((resolve) => (exited = resolve));
    const dropRequest = (requestId: string) => {
      state.requests = state.requests.filter(({ request }) => request.requestId !== requestId);
    };

    const off = session.onEvent((event) => {
      if (event.type === 'permission' && isOwnTool?.(event.toolName)) return;
      context.emit({ name: 'runs.event', payload: { runId: record.id, pipelineId: record.pipelineId, event: { type: 'agent', stepId, event } } });
      switch (event.type) {
        case 'started':
          turn.reportedModel = event.model;
          break;
        case 'text':
          turn.text += event.delta;
          break;
        case 'usage':
          turn.usage.inputTokens = add(turn.usage.inputTokens, event.inputTokens);
          turn.usage.outputTokens = add(turn.usage.outputTokens, event.outputTokens);
          turn.usage.costUsd = add(turn.usage.costUsd, event.costUsd);
          break;
        case 'permission': {
          const { requestId, toolName, kind: toolKind, title, detail, paths } = event;
          state.requests.push({ request: { type: 'permission', requestId, stepId, toolName, kind: toolKind, title, detail, paths }, session });
          emitRun(record);
          break;
        }
        case 'question':
          state.requests.push({ request: { type: 'question', requestId: event.requestId, stepId, questions: event.questions }, session });
          emitRun(record);
          break;
        case 'requestCancelled':
          dropRequest(event.requestId);
          emitRun(record);
          break;
        case 'turnEnd':
          turn.turnEnd = event;
          break;
        case 'exit':
          exited();
          break;
      }
    });
    // After our own listener: the first subscriber gets the events queued at start.
    const offExtra = onSession?.(session) ?? (() => {});

    try {
      if (!signal.aborted) await Promise.race([session.prompt(prompt), exit]);
    } catch (error) {
      turn.failure = (error as Error).message;
    } finally {
      signal.removeEventListener('abort', closeOnStop);
      await session.close().catch(() => {});
      off();
      offExtra();
      working();
      state.requests = state.requests.filter((entry) => entry.session !== session);
    }
    return turn;
  }

  // ---- the API -------------------------------------------------------------------------------

  async function pickAgent(item: PipelineEntry): Promise<AgentId> {
    let agentId = item.settings.agentId ?? registry.defaultAgent();
    if (!agentId) {
      await registry.list();
      agentId = registry.defaultAgent();
    }
    if (!agentId) throw new Error('No agent is ready. Install one and sign in on the Agents page.');
    await detectionOf(agentId);
    const agent = registry.info(agentId);
    if (agent.auth.state === 'signedOut') throw new Error(`${agent.name} isn't signed in.`);
    return agentId;
  }

  function isActive(record: RunRecord): boolean {
    return record.status === 'running' || record.status === 'waiting' || live.has(record.id);
  }

  async function start({ pipelineId, inputs }: { pipelineId: string; inputs: InputValues }): Promise<RunInfo> {
    const item = entry(pipelineId);
    const loaded = await loadPipeline(item.folder);
    if (!loaded.ok) throw new Error(`This pipeline can't run: ${problemText(loaded.problems)}`);
    const pipeline = loaded.pipeline;
    const runner = item.settings.runner ?? defaultRunner(pipeline);
    if (runner === 'steps' && pipeline.steps.length === 0) throw new Error('This pipeline has no steps. Run it with a coordinator.');
    const checked = checkInputs(pipeline.inputs, inputs);
    if (!checked.ok) throw new Error(checked.problems.map((problem) => problem.message).join(' '));
    const agentId = await pickAgent(item);

    // No await from here until the record exists, so two starts can't both pass the check.
    const runs = runsOf(pipelineId);
    const busy = [...runs.values()].find(isActive);
    if (busy) throw new Error(`Run ${busy.number} is still ${busy.status === 'waiting' ? 'waiting' : 'running'}. Stop it first.`);
    if (undoing.has(pipelineId)) throw new Error('The last run is being undone.');
    const previous = latest(pipelineId);
    const record: RunRecord = {
      version: 1,
      id: shortId((id) => runs.has(id)),
      pipelineId,
      number: (previous?.number ?? 0) + 1,
      status: 'running',
      runner,
      agentId,
      mode: item.settings.mode,
      alwaysAsk: item.settings.alwaysAsk,
      inputs: checked.values,
      startedAt: now(),
      endedAt: null,
      plan: runner === 'steps' ? pipeline.steps.map((step) => ({ id: step.id, agent: step.agent })) : [],
      gates: [],
      feedback: [],
      checkpoints: { before: null, run: null, undo: null },
      error: null,
    };
    runs.set(record.id, record);
    saveRun(dataDir, record);

    launch(record, async (checkpoints) => {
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
    return info(record, pipeline);
  }

  async function stop({ runId }: { runId: string }): Promise<RunInfo> {
    const record = findRun(runId);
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
    const record = findRun(runId);
    const { canResume } = runFlags(record, latest(record.pipelineId)?.id === record.id, live.has(runId));
    if (!canResume) throw new Error(`Run ${record.number} can't be resumed.`);
    // A step's gate that was rejected asks again. A coordinator's own approvals stay, so asking again gets the same answer.
    const gates = record.gates.filter((gate) => gate.state !== 'rejected' || gate.stepId.startsWith('approval-'));
    Object.assign(record, { status: 'running', error: null, endedAt: null, gates });
    changed(record, true);
    launch(record);
    return info(record);
  }

  async function decide(params: { runId: string; stepId: string; decision: 'approve' | 'reject'; comment?: string }): Promise<RunInfo> {
    const record = findRun(params.runId);
    const gate = record.gates.find((item) => item.stepId === params.stepId);
    if (!gate || gate.state !== 'pending') throw new Error("That step isn't waiting for approval.");
    const decision = params.decision === 'approve' ? 'approved' : 'rejected';
    Object.assign(gate, { state: decision, comment: params.comment?.trim() || null, decidedAt: now() });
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
        launch(record);
      } else {
        finish(record, 'stopped', reason);
      }
    } else {
      changed(record);
    }
    return info(record);
  }

  async function answer({ runId, requestId, answer: reply }: { runId: string; requestId: string; answer: RequestAnswer }) {
    const record = findRun(runId);
    const state = live.get(runId);
    const open = state?.requests.find(({ request }) => request.requestId === requestId);
    if (!state || !open) throw new Error('That request is no longer open.');
    await open.session.answer(requestId, reply);
    state.requests = state.requests.filter((entry) => entry !== open);
    emitRun(record);
    return {};
  }

  async function feedback({ runId, verdict, comment }: { runId: string; verdict: FeedbackVerdict; comment: string | null }) {
    const record = findRun(runId);
    record.feedback = [...record.feedback, { verdict, comment: comment?.trim() || null, at: now() }];
    changed(record);
    return info(record);
  }

  async function undo({ pipelineId }: { pipelineId: string }): Promise<RunInfo> {
    const item = entry(pipelineId);
    const record = latest(pipelineId);
    if (!record) throw new Error('This pipeline has no runs to undo.');
    if (record.status === 'undone') throw new Error(`Run ${record.number} is already undone.`);
    if (isActive(record)) throw new Error(`Run ${record.number} is still going. Stop it first.`);
    if (undoing.has(pipelineId)) throw new Error('The last run is already being undone.');
    undoing.add(pipelineId);
    try {
      const checkpoints = checkpointsOf(item);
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
    const pipeline = await pipelineOf(pipelineId);
    const runs = [...runsOf(pipelineId).values()].sort((a, b) => b.number - a.number);
    return Promise.all(runs.map((record) => info(record, pipeline)));
  }

  async function estimate({ pipelineId }: { pipelineId: string }): Promise<StepEstimate[]> {
    const item = entry(pipelineId);
    const loaded = await loadPipeline(item.folder);
    if (!loaded.ok) throw new Error(`This pipeline can't run: ${problemText(loaded.problems)}`);
    const agentId = item.settings.agentId ?? registry.defaultAgent();
    return loaded.pipeline.steps.map((step) => ({
      stepId: step.id,
      estimate: estimateFor(loaded.pipeline, pipelineId, step.id, agentId),
      price: step.gate?.cost ?? null,
    }));
  }

  return {
    latest,
    isActive: (pipelineId: string) => [...runsOf(pipelineId).values()].some(isActive),
    handlers: {
      'runs.start': start,
      'runs.stop': stop,
      'runs.resume': resume,
      'runs.list': list,
      'runs.get': ({ runId }: { runId: string }) => info(findRun(runId)),
      'runs.answer': answer,
      'runs.decide': decide,
      'runs.feedback': feedback,
      'runs.undo': undo,
      'runs.estimate': estimate,
    },
    /** Ends every agent the runs started, for shutdown. Records stay as they are; startup labels them. */
    async closeAll(): Promise<void> {
      const states = [...live.values()];
      for (const state of states) {
        state.closing = true;
        state.abort.abort();
      }
      await Promise.all(states.map((state) => state.done));
      await Promise.all(emits.values());
    },
  };
}

export type Runs = ReturnType<typeof createRuns>;
