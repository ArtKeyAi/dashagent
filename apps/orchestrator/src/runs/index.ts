import {
  checkInputs,
  DEFAULT_MAX_TURNS,
  defaultRunner,
  gateFor,
  isAlwaysAsk,
  loadPipeline,
  ONE_STEP_ID,
  runFlags,
  scriptOf,
  type Pipeline,
  type PipelineStep,
  type RunRecord,
  type Workflow,
} from '@dashagent/pipeline';
import { DEFAULT_WORKFLOW, RpcError, type AgentId, type FeedbackVerdict, type InputValues, type RecordLink, type RequestAnswer, type RunInfo, type StepEstimate, type Tier } from '@dashagent/types';
import { HOST_ORIGIN, type CallOrigin, type ServiceContext } from '../context';
import { createSecrets } from '../dashboards/secrets';
import { UndoConflictError } from '../pipelines/checkpoints';
import { noteAppWrite } from '../pipelines/edit/app-writes';
import { checkRequirements, missingRefusal, refuseMissing, requirementsFor, requirementsInput, type ConnectDeps } from '../pipelines/requirements';
import { shortId, type PipelineEntry } from '../pipelines/store';
import type { Records } from '../records';
import type { Work } from '../routing';
import { coordinatorWork, orchestratorWork, stepWork, taskWork } from '../routing/work';
import { saveRun } from './files';
import { createHistory } from './history';
import { checkpointsOf, problemText, runIsActive, type Live, type RunKit } from './kit';
import { createLocks } from './locks';
import { launch } from './loop';
import { scriptCommand, scriptEnv, scriptFile } from './script';
import { flushPendingWrites } from '../pipelines/edit/batch';
import { learningWaits } from './learning-wait';
import { createRunView } from './view';

export { problemText } from './kit';

/**
 * Runs (M3 "Runs", M5b "Runs"): the `runs.*` methods over the run loop. A run follows a workflow (steps, or free with
 * an orchestrator), or is a task (alone, or an orchestrator with subagents) or a script. The record on disk is the
 * truth between restarts; while a run is live, its in-memory record is, saved after each change. Runs of one
 * pipeline may overlap (D12); a run that overlapped another can't be undone.
 */

/** Bridge tools answer within this, then say "still waiting, call again" (agents cut calls off at 3 to 5 minutes). */
const TOOL_WAIT_MS = 120_000;

export interface RunsDeps {
  context: ServiceContext;
  entry(pipelineId: string): PipelineEntry;
  pipelineIds(): string[];
  records: Records;
  /** A run started, waits, ended or was undone: the pipelines list shows that. */
  onStateChange(): void;
  now?: () => number;
  toolWaitMs?: number;
  /** MCP sign-in and the source project, for the requirements check and the launches. */
  connect?: ConnectDeps;
}

type DecideParams = { runId: string; stepId: string; decision: 'approve' | 'reject'; comment?: string };

/** A gate decision with what the public API doesn't carry: whether a dashboard made it (M5 decision 5). */
export type DecideGate = (params: DecideParams, options: { byDashboard: boolean }) => Promise<RunInfo>;

export const APPROVE_IN_APP = "Approve this in the app's approval sheet.";
export const SKIP_ONLY_YOU = 'Only you can skip approval, from the app or in your own words in the chat.';

/**
 * Whether a run starts pre-approved (decision 1, after M5b): only when the user asks for it themselves, from the app's
 * own UI or a chat turn they typed. A dashboard, a chat turn a dashboard's message started, or anything else is refused.
 * "Approve everything" (`approveAll`) implies skipping approval, under the same rule, and adds `all`.
 */
export function preApprovalOf(skipApproval: boolean | undefined, origin: CallOrigin = HOST_ORIGIN, approveAll?: boolean): RunRecord['preApproved'] {
  if (!skipApproval && !approveAll) return undefined;
  const all = approveAll ? { all: true } : {};
  // M6: the scheduler passes a schedule's pre-approval, naming the schedule, only when you set it and its target is
  // unchanged. A schedule a dashboard or an agent made (`fromDashboard`) never carries one.
  if (origin.by === 'schedule' && !origin.fromDashboard && origin.scheduleId) return { by: 'schedule', ...all };
  if (!usersOwn(origin)) throw new Error(SKIP_ONLY_YOU);
  return { by: origin.by === 'chat' ? 'chat' : 'host', ...all };
}

/** The app's own UI, or a chat turn the user typed: the only callers that act on the user's own word. */
const usersOwn = (origin: CallOrigin) => (origin.by === 'host' || origin.by === 'chat') && !origin.fromDashboard;

/**
 * M6: the scheduler continuing its own schedule's run (after a usage hold), vouching that the schedule's pre-approval
 * still holds (its target unchanged). It sends no `scheduleId` when it can't vouch, and the run's skip ends.
 */
const schedulersOwn = (origin: CallOrigin, record: RunRecord) =>
  origin.by === 'schedule' && !origin.fromDashboard && !!origin.scheduleId && origin.scheduleId === record.scheduleId;

export function createRuns({ context, entry, pipelineIds, records, onStateChange, now = Date.now, toolWaitMs = TOOL_WAIT_MS, connect = {} }: RunsDeps) {
  const { dataDir, registry } = context;
  const history = createHistory({ dataDir, pipelineIds, now });
  const live = new Map<string, Live>();
  const undoing = new Set<string>();
  /** Shutdown has begun: no run starts or continues after `closeAll` took its list of live runs. */
  let closing = false;
  const notClosing = () => {
    if (closing) throw new Error('The app is closing.');
  };
  const view = createRunView({ context, entry, history, live });
  const { info } = view;
  const waitForLearning = learningWaits(context);

  const changed = (record: RunRecord, stateChange = false) => {
    saveRun(dataDir, record);
    view.emitRun(record);
    if (stateChange) onStateChange();
  };
  const finish: RunKit['finish'] = (record, status, error) => {
    Object.assign(record, { status, error, endedAt: now() });
    delete record.held;
    changed(record, true);
  };
  const kit: RunKit = {
    context,
    dataDir,
    now,
    entry,
    history,
    live,
    locks: createLocks(),
    records,
    secrets: createSecrets(context, now),
    toolWaitMs,
    connect,
    emitRun: view.emitRun,
    changed,
    finish,
  };

  /**
   * The run's agent (M6b): where its first agent session would run now. A steps run's steps each route at their own
   * session, so this is its first agent step's; an orchestrator or coordinator keeps it for the whole run.
   */
  async function runAgent(work: Work): Promise<AgentId> {
    return (await context.routing.pick(work)).agentId;
  }

  /** A steps run's first agent step, as routing sees it; a run of scripts only still names an agent (it needs none signed in). */
  function firstStepWork(item: PipelineEntry, pipeline: Pipeline, steps: PipelineStep[], workflow: string): Work {
    const first = steps.find((step) => !step.script);
    const base = { pipeline, pipelineId: item.id, agentId: item.settings.agentId, mode: item.settings.mode };
    return first ? stepWork({ ...base, step: first, workflow }) : { kind: 'step', tier: null, pipelineId: item.id, wanted: item.settings.agentId, wantedBy: 'pipeline' };
  }

  const freeWork = (item: PipelineEntry, pipeline: Pipeline, workflow: Workflow) =>
    orchestratorWork({
      pipeline,
      pipelineId: item.id,
      agentId: item.settings.agentId,
      mode: item.settings.mode,
      workflow,
      title: workflow.title,
      instruction: workflow.instructions ?? '',
      tier: workflow.tier,
    });

  /** M6: a scheduled run starts on a fresh usage reading (one older than 5 minutes is read again), which its schedule logs. */
  async function freshForSchedule(agentId: AgentId, origin: CallOrigin | undefined): Promise<void> {
    if (origin?.by === 'schedule') await registry.limits.fresh(agentId).catch(() => null);
  }

  const isActive = (record: RunRecord) => runIsActive(live, record);

  /** The pipeline, once it loads and has what it needs: setup, keys, MCP servers, tools, files and dependencies. */
  async function loadRunnable(item: PipelineEntry): Promise<Pipeline> {
    const loaded = await loadPipeline(item.folder);
    if (!loaded.ok) throw new Error(`This pipeline can't run: ${problemText(loaded.problems)}`);
    refuseMissing(checkRequirements(await requirementsInput(context, item.id, loaded.pipeline, connect)));
    return loaded.pipeline;
  }

  /** A run started from a data row names a collection the pipeline has. */
  function checkLink(pipeline: Pipeline, link: RecordLink | undefined): RecordLink | null {
    if (!link) return null;
    if (!pipeline.collections.some((collection) => collection.name === link.collection)) throw new Error(`This pipeline has no collection "${link.collection}".`);
    return link;
  }

  type BeginFields = Pick<RunRecord, 'kind' | 'runner' | 'agentId' | 'inputs' | 'plan'> &
    Partial<Pick<RunRecord, 'task' | 'script' | 'workflow' | 'record' | 'turns' | 'preApproved'>>;

  /**
   * Creates the run's record and starts its loop. Runs of a pipeline may overlap (D12): both are marked, and neither
   * can be undone, because each run's checkpoint commit takes in whatever else changed meanwhile.
   */
  function begin(item: PipelineEntry, fields: BeginFields, origin: CallOrigin = HOST_ORIGIN): RunRecord {
    const pipelineId = item.id;
    notClosing();
    if (undoing.has(pipelineId)) throw new Error('The last run is being undone.');
    const runs = history.runsOf(pipelineId);
    const active = [...runs.values()].filter(isActive);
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
      startedBy: origin.by,
      ...(origin.fromDashboard ? { fromDashboard: true } : {}),
      ...(origin.by === 'schedule' && origin.scheduleId ? { scheduleId: origin.scheduleId } : {}),
      ...(active.length > 0 ? { overlappedWith: active.map((other) => other.number) } : {}),
      ...fields,
    };
    if (!record.preApproved) delete record.preApproved;
    for (const other of active) {
      other.overlappedWith = [...(other.overlappedWith ?? []), record.number];
      changed(other);
    }
    runs.set(record.id, record);
    saveRun(dataDir, record);

    launch(kit, record, async (checkpoints) => {
      // A stopped or failed run gets its one commit now, so runs never mix.
      if (previous && !previous.checkpoints.run && (previous.status === 'stopped' || previous.status === 'failed')) {
        previous.checkpoints.run = await checkpoints.checkpoint(`Run ${previous.number}`);
        saveRun(dataDir, previous);
      }
      // A dashboard's pending file writes become their own change first, with their own undo (M6).
      await flushPendingWrites(record.pipelineId);
      await checkpoints.checkpoint(`Changes before run ${record.number}`);
      record.checkpoints.before = await checkpoints.head();
      changed(record);
    });
    onStateChange();
    return record;
  }

  /** Runs a workflow; `default` (the top-level steps or coordinator) when none is named, exactly as before M5b. */
  async function start(
    params: { pipelineId: string; inputs: InputValues; workflow?: string; record?: RecordLink; skipApproval?: boolean; approveAll?: boolean },
    origin?: CallOrigin,
  ): Promise<RunInfo> {
    const preApproved = preApprovalOf(params.skipApproval, origin, params.approveAll);
    const item = entry(params.pipelineId);
    const pipeline = await loadRunnable(item);
    const workflowId = params.workflow ?? DEFAULT_WORKFLOW;
    const workflow = pipeline.workflows.find((candidate) => candidate.id === workflowId);
    if (!workflow) throw new Error(`This pipeline has no workflow "${workflowId}".`);
    const link = checkLink(pipeline, params.record);
    if (workflowId === DEFAULT_WORKFLOW) {
      const runner = item.settings.runner ?? defaultRunner(pipeline);
      if (runner === 'steps' && pipeline.steps.length === 0) {
        throw new Error(pipeline.allSteps.length > 0 ? 'Every step is turned off. Turn one on to run it.' : 'This pipeline has no steps. Run it with a coordinator.');
      }
      await waitForLearning(item.id);
      const checked = checkInputs(pipeline.inputs, params.inputs);
      if (!checked.ok) throw new Error(checked.problems.map((problem) => problem.message).join(' '));
      const base = { pipeline, pipelineId: item.id, agentId: item.settings.agentId, mode: item.settings.mode };
      const agentId = await runAgent(runner === 'steps' ? firstStepWork(item, pipeline, pipeline.steps, DEFAULT_WORKFLOW) : coordinatorWork(base));
      await freshForSchedule(agentId, origin);
      const plan = runner === 'steps' ? pipeline.steps.map((step) => ({ id: step.id, agent: step.agent })) : [];
      const record = begin(item, { kind: 'pipeline', runner, agentId, inputs: checked.values, plan, workflow: DEFAULT_WORKFLOW, record: link, preApproved }, origin);
      return info(record, pipeline);
    }
    const checked = checkInputs(workflow.inputs, params.inputs);
    if (!checked.ok) throw new Error(checked.problems.map((problem) => problem.message).join(' '));
    if (workflow.kind === 'steps' && workflow.steps.length === 0) throw new Error(`Every step of ${workflow.title} is turned off. Turn one on to run it.`);
    await waitForLearning(item.id);
    const free = workflow.kind === 'free';
    const agentId = await runAgent(free ? freeWork(item, pipeline, workflow) : firstStepWork(item, pipeline, workflow.steps, workflow.id));
    await freshForSchedule(agentId, origin);
    const record = begin(
      item,
      {
        kind: 'pipeline',
        runner: free ? 'coordinator' : 'steps',
        agentId,
        inputs: checked.values,
        plan: free ? [] : workflow.steps.map((step) => ({ id: step.id, agent: step.agent })),
        workflow: workflow.id,
        record: link,
        turns: free ? { used: 0, limit: workflow.maxTurns ?? DEFAULT_MAX_TURNS } : null,
        preApproved,
      },
      origin,
    );
    return info(record, pipeline);
  }

  /**
   * A task (D2). With `agents`, an orchestrator runs it with those subagents, on the pipeline's agent and mode. Without,
   * it's M5's one-off task: one agent with the pipeline's whole context.
   */
  async function task(
    params: {
      pipelineId: string;
      title: string;
      prompt: string;
      tier?: Tier;
      agents?: string[];
      inputs?: InputValues;
      maxTurns?: number;
      record?: RecordLink;
      skipApproval?: boolean;
      approveAll?: boolean;
    },
    origin?: CallOrigin,
  ): Promise<RunInfo> {
    const preApproved = preApprovalOf(params.skipApproval, origin, params.approveAll);
    const item = entry(params.pipelineId);
    const pipeline = await loadRunnable(item);
    const link = checkLink(pipeline, params.record);
    const agents = params.agents?.length ? [...new Set(params.agents)] : null;
    for (const agent of agents ?? []) {
      if (!pipeline.agents.some((file) => file.name === agent)) throw new Error(`There is no agents/${agent}.md.`);
    }
    await waitForLearning(item.id);
    const base = { pipeline, pipelineId: item.id, agentId: item.settings.agentId, mode: item.settings.mode, title: params.title.trim(), instruction: params.prompt, tier: params.tier ?? null };
    const agentId = await runAgent(agents ? orchestratorWork({ ...base, workflow: null }) : taskWork(base));
    const maxTurns = params.maxTurns ?? DEFAULT_MAX_TURNS;
    const record = begin(
      item,
      {
        kind: 'task',
        runner: agents ? 'coordinator' : 'steps',
        agentId,
        inputs: params.inputs ?? {},
        plan: agents ? [] : [{ id: ONE_STEP_ID.task, agent: ONE_STEP_ID.task }],
        task: { title: params.title.trim(), prompt: params.prompt, tier: params.tier ?? 'standard', ...(agents ? { agents, maxTurns } : {}) },
        script: undefined,
        record: link,
        turns: agents ? { used: 0, limit: maxTurns } : null,
        preApproved,
      },
      origin,
    );
    return info(record, pipeline);
  }

  /** Runs a script (a name under `scripts:`, or a file under `scripts/` or `bin/`) with no agent: a run with one step (M5). */
  async function script(params: { pipelineId: string; path: string; args?: string[] }, origin?: CallOrigin): Promise<RunInfo> {
    const item = entry(params.pipelineId);
    const pipeline = await loadRunnable(item);
    const path = scriptOf(pipeline, params.path)?.path ?? params.path;
    const file = scriptFile(item.folder, path);
    const args = params.args ?? [];
    // Refuses what the interpreter can't take (a batch file's unsafe arguments, a missing Python) before the run exists.
    scriptCommand(file, args, scriptEnv({ folder: item.folder, keys: {}, hasBin: pipeline.declares.hasBin }));
    // No agent runs, so none has to be signed in. The record still names one: the pipeline's, else the default.
    const agentId = item.settings.agentId ?? registry.defaultAgent() ?? 'claude';
    const stepId = ONE_STEP_ID.script;
    const record = begin(
      item,
      { kind: 'script', runner: 'steps', agentId, inputs: {}, plan: [{ id: stepId, agent: stepId }], task: undefined, script: { path, args } },
      origin,
    );
    return info(record, pipeline);
  }

  async function stop({ runId }: { runId: string }): Promise<RunInfo> {
    const record = history.findRun(runId);
    const state = live.get(runId);
    if (state) {
      state.abort.abort();
      await state.done;
      // Held just as it was stopped: Stop wins.
      if (record.held) finish(record, 'stopped', null);
    } else if (record.status === 'running' || record.status === 'waiting') {
      finish(record, 'stopped', null);
    } else {
      throw new Error(`Run ${record.number} isn't running.`);
    }
    return info(record);
  }

  /**
   * Resumes a stopped or failed run (the latest). M6: the scheduler also continues a run the usage guard held, keeping
   * its pre-approval when it vouches for its own schedule (`schedulersOwn`); nothing else continues a held run.
   */
  async function resume({ runId }: { runId: string }, origin: CallOrigin = HOST_ORIGIN): Promise<RunInfo> {
    const record = history.findRun(runId);
    notClosing();
    const held = !!record.held && record.status === 'running' && !live.has(runId);
    if (held) {
      if (origin.by !== 'schedule') throw new Error(`Run ${record.number} is held until the plan limit resets; it continues on its own.`);
    } else {
      const { canResume } = runFlags(record, history.latest(record.pipelineId)?.id === record.id, live.has(runId));
      if (!canResume) throw new Error(`Run ${record.number} can't be resumed.`);
    }
    // Nothing continues while something it needs is missing. A held run that can't go on ends here, rather than waiting.
    const checked = await requirementsFor(context, entry(record.pipelineId), connect);
    const refusal = checked ? missingRefusal(checked.items) : null;
    if (refusal) {
      if (held) finish(record, 'failed', refusal);
      throw new RpcError('requirements_missing', refusal);
    }
    // A skip of approval was the user's, for the run they started: resumed by anything else, its gates wait again.
    if (record.preApproved && !usersOwn(origin) && !schedulersOwn(origin, record)) delete record.preApproved;
    // A step's gate that was rejected asks again. A coordinator's own approvals stay, so asking again gets the same answer.
    const gates = record.gates.filter((gate) => gate.state !== 'rejected' || gate.stepId.startsWith('approval-'));
    Object.assign(record, { status: 'running', error: null, endedAt: null, gates });
    delete record.held;
    changed(record, true);
    launch(kit, record);
    return info(record);
  }

  /**
   * Decides a gate. Money, publish, send and delete gates can't be decided by a dashboard, nor by a chat turn a
   * dashboard's message started (D11): those are a click in the app's approval sheet or the user's words in the chat.
   */
  async function decide(params: DecideParams, origin: CallOrigin = HOST_ORIGIN): Promise<RunInfo> {
    const record = history.findRun(params.runId);
    const gate = record.gates.find((item) => item.stepId === params.stepId);
    if (!gate || gate.state !== 'pending') throw new Error("That step isn't waiting for approval.");
    if (isAlwaysAsk(gate.spec.kind) && (origin.by === 'dashboard' || origin.fromDashboard)) throw new Error(APPROVE_IN_APP);
    const decision = params.decision === 'approve' ? 'approved' : 'rejected';
    Object.assign(gate, { state: decision, comment: params.comment?.trim() || null, decidedAt: now(), byDashboard: origin.by === 'dashboard', decidedBy: origin.by });
    const reason = `Rejected at "${gate.spec.label ?? params.stepId}"${gate.comment ? `: ${gate.comment.replace(/[.!?]+$/, '')}` : ''}.`;

    const state = live.get(record.id);
    const waiter = state?.gates.get(params.stepId);
    if (waiter) {
      // A steps run stops when one of its steps is rejected; a coordinator, an orchestrator or a step's own script call hears it and goes on.
      if (decision === 'rejected' && record.runner === 'steps' && record.plan.some((step) => step.id === params.stepId)) record.error = reason;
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
    await open.answer(reply);
    state.requests = state.requests.filter((entry) => entry !== open);
    // M6: a reason given on a step's card is kept, so the learning loop can turn it into a rule.
    if (reply.type === 'permission' && reply.message?.trim()) {
      const kept = { requestId, stepId: open.request.stepId, decision: reply.decision, message: reply.message.trim(), at: now() };
      record.answers = [...(record.answers ?? []), kept];
      changed(record);
    } else {
      view.emitRun(record);
    }
    return {};
  }

  async function feedback({ runId, verdict, comment }: { runId: string; verdict: FeedbackVerdict; comment: string | null }, origin: CallOrigin = HOST_ORIGIN) {
    const record = history.findRun(runId);
    // M6: where it was given (the learning loop counts every source; a schedule never gives feedback).
    const by = origin.by === 'dashboard' || origin.fromDashboard ? 'dashboard' : origin.by === 'chat' ? 'chat' : 'host';
    record.feedback = [...record.feedback, { verdict, comment: comment?.trim() || null, at: now(), by }];
    changed(record);
    return info(record);
  }

  /**
   * Undoes the pipeline's last run: its commit is reverted. A run that overlapped another keeps its file changes (they
   * can't be told apart) and loses only its record changes; the returned run's `error` says so.
   */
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
      if (record.overlappedWith?.length) {
        // Its file changes can't be told apart from the other runs', so they stay; its own record logs are its alone (D7, D12).
        const removed = await records.removeRunLogs(pipelineId, record);
        noteAppWrite(pipelineId, removed);
        record.checkpoints.undo = removed.length > 0 ? await checkpoints.commitPaths(removed, `Undo the records of run ${record.number}`) : null;
        const others = record.overlappedWith.map((number) => `run ${number}`).join(', ');
        record.status = 'undone';
        record.error = `Run ${record.number} ran alongside ${others}, so its file changes can't be told apart and stay as they are. Its record changes were undone.`;
        changed(record, true);
        await records.changedAll(pipelineId);
        return await info(record);
      }
      if (!record.checkpoints.run && record.status !== 'completed') {
        record.checkpoints.run = await checkpoints.checkpoint(`Run ${record.number}`);
      }
      if (record.checkpoints.run) {
        // The app's own write (M6): the chat's after-turn sweep leaves the files the revert puts back alone.
        const reverted = await checkpoints.changedFiles(`${record.checkpoints.run}~1`, record.checkpoints.run).catch(() => []);
        noteAppWrite(
          pipelineId,
          reverted.map((file) => file.path),
        );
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
      // The run's record logs went with its commit, so every collection is read again.
      await records.changedAll(pipelineId);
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

  /**
   * The expected cost of each step of a workflow's next run (the top-level steps when none is named). Script steps have
   * no agent usage, only their declared price; a free workflow has no steps to estimate.
   */
  async function estimate({ pipelineId, workflow }: { pipelineId: string; workflow?: string }): Promise<StepEstimate[]> {
    const item = entry(pipelineId);
    const loaded = await loadPipeline(item.folder);
    if (!loaded.ok) throw new Error(`This pipeline can't run: ${problemText(loaded.problems)}`);
    const pipeline = loaded.pipeline;
    let steps = pipeline.steps;
    if (workflow && workflow !== DEFAULT_WORKFLOW) {
      const found = pipeline.workflows.find((candidate) => candidate.id === workflow);
      if (!found) throw new Error(`This pipeline has no workflow "${workflow}".`);
      if (found.kind === 'free') return [];
      steps = found.steps;
    }
    // M6b: each step's estimate is for the agent and model it would route to now.
    const flow = workflow ?? DEFAULT_WORKFLOW;
    return Promise.all(
      steps.map(async (step) =>
        step.script
          ? { stepId: step.id, estimate: await view.estimateFor(null, pipelineId, step.id, flow), price: gateFor(pipeline, { kind: 'script', ref: step.script.ref })?.cost ?? null }
          : { stepId: step.id, estimate: await view.estimateFor(pipeline, pipelineId, step.id, flow, steps), price: step.gate?.cost ?? null },
      ),
    );
  }

  return {
    latest: history.latest,
    /** For the dashboard service, through `service.ts`: `byDashboard` is a dashboard origin. */
    decide: ((params, { byDashboard }) => decide(params, byDashboard ? { by: 'dashboard' } : HOST_ORIGIN)) satisfies DecideGate,
    isActive: (pipelineId: string) => [...history.runsOf(pipelineId).values()].some(isActive),
    /** M6: true while any run of the pipeline waits for you (a gate, or a step's card), not only the latest. */
    waiting: (pipelineId: string) =>
      [...history.runsOf(pipelineId).values()].some((record) => record.status === 'waiting' || (live.get(record.id)?.requests.length ?? 0) > 0),
    /** M6: keeps the outcome you recorded on the run (the outcomes service checks the fields first). Null clears a field. */
    async setOutcome(runId: string, values: Record<string, string | number | boolean | null>): Promise<RunInfo> {
      const record = history.findRun(runId);
      const merged = { ...(record.outcome ?? {}) };
      for (const [field, value] of Object.entries(values)) {
        if (value === null) delete merged[field];
        else merged[field] = value;
      }
      record.outcome = Object.keys(merged).length > 0 ? merged : null;
      changed(record);
      return info(record);
    },
    handlers: {
      'runs.start': start,
      'runs.stop': stop,
      'runs.resume': resume,
      'runs.list': list,
      'runs.get': ({ runId }: { runId: string }) => info(history.findRun(runId)),
      'runs.answer': answer,
      'runs.decide': (params: DecideParams, origin?: CallOrigin) => decide(params, origin),
      'runs.feedback': feedback,
      'runs.undo': undo,
      'runs.estimate': estimate,
      'runs.task': task,
      'runs.script': script,
    },
    /** Ends every agent the runs started, for shutdown. Records stay as they are; startup labels them. */
    async closeAll(): Promise<void> {
      closing = true;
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
