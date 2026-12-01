import { randomUUID } from 'node:crypto';
import type { Suite } from '@dashagent/suite';
import type {
  AgentEvent,
  DashboardFrameEvent,
  DevLogInput,
  FeedbackVerdict,
  GateSpec,
  GateState,
  InputValues,
  OutcomeValues,
  RecordLink,
  RunInfo,
  RunStep,
  StepEstimate,
  Usage,
} from '@dashagent/types';
import { safetyOf } from './actions';

/**
 * Runs in `dev`, in the style of the harness's run player (`packages/dashboard/harness/fake-host.ts`): a workflow's
 * stages are its subagents, each "working" for a few beats with `step` events, and a gated one waits for a decision.
 * No agent runs: every run but an action's is simulated. A tracked action's run is real: its one stage runs the
 * script once its gate (if any) is approved. A gate is decided by a person's click in the dev page, or by the
 * dashboard's own `runs.decide`, as in the app.
 */

/** The suite id a dashboard sees in `dev`. */
export const DEV_SUITE_ID = 'devsuite';

export const newId = () => randomUUID().replaceAll('-', '').slice(0, 8);

const SIMULATED = 'Simulated by dashagent dev: no agent ran.';

/** What one stage does: nothing (simulated), or real work that says how it went. */
export type StageWork = (run: RunInfo, approved: boolean) => Promise<{ ok: boolean; summary: string | null; error: string | null; changed: boolean }>;

interface Stage {
  id: string;
  agent: string;
  title: string;
  gate: GateSpec | null;
  /** The gate's step id: the stage's id, or `action:<name>#1` for an action. */
  gateId: string;
  /** What waits, in the log: the step id, or `action:<name>`. */
  target: string;
  work: StageWork | null;
}

export interface PendingGate {
  runId: string;
  runNumber: number;
  stepId: string;
  target: string;
  gate: GateSpec;
  /** What the run is: the workflow's, task's or action's title. */
  title: string;
}

export interface RunsDeps {
  suite: () => Suite;
  emit: (event: DashboardFrameEvent) => void;
  log: (entry: DevLogInput) => void;
  /** The pending gates changed: the page shows them in its approval sheet. */
  gatesChanged: (pending: PendingGate[]) => void;
  /** A run's undo: removes its own record logs. */
  removeRunLogs: (run: { id: string; number: number }) => void;
  /** One simulated beat, in ms. */
  pace: number;
}

const zeroUsage = (durationMs: number): Usage => ({ inputTokens: null, outputTokens: null, costUsd: null, durationMs });

const step = (stage: Stage, partial: Partial<RunStep> = {}): RunStep => ({
  id: stage.id,
  agent: stage.agent,
  title: stage.title,
  status: 'pending',
  summary: null,
  error: null,
  usage: null,
  startedAt: null,
  endedAt: null,
  waitingFor: null,
  ...partial,
});

const ACTIVE = new Set(['running', 'waiting']);

export function createRuns(deps: RunsDeps) {
  const runs: RunInfo[] = [];
  const stages = new Map<string, Stage[]>();
  const titles = new Map<string, string>();
  const resumers = new Map<string, () => void>();
  const timers = new Set<ReturnType<typeof setTimeout>>();

  const later = (beats: number, fn: () => void) => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      fn();
    }, beats * deps.pace);
    timers.add(timer);
  };

  const find = (runId: string): RunInfo => {
    const found = runs.find((run) => run.id === runId);
    if (!found) throw new Error("that run isn't one of this suite's runs.");
    return found;
  };

  const pending = (): PendingGate[] =>
    runs.flatMap((run) =>
      run.status === 'waiting'
        ? run.gates
            .filter((gate) => gate.state === 'pending')
            .map((gate) => ({
              runId: run.id,
              runNumber: run.number,
              stepId: gate.stepId,
              target: stages.get(run.id)?.find((stage) => stage.gateId === gate.stepId)?.target ?? gate.stepId,
              gate: gate.spec,
              title: titles.get(run.id) ?? `Run ${run.number}`,
            }))
        : [],
    );

  const put = (next: RunInfo): RunInfo => {
    const index = runs.findIndex((run) => run.id === next.id);
    const before = index >= 0 ? runs[index] : undefined;
    if (index >= 0) runs[index] = next;
    else runs.unshift(next);
    if (before?.status !== next.status) {
      deps.log({ type: 'run', runId: next.id, kind: next.kind, workflow: next.workflow ?? null, status: next.status, simulated: next.kind !== 'action' });
    }
    deps.emit({ type: 'run', run: next });
    return next;
  };

  const setStep = (run: RunInfo, stepId: string, change: Partial<RunStep>): RunInfo => ({
    ...run,
    steps: run.steps.map((item) => (item.id === stepId ? { ...item, ...change } : item)),
  });

  const agentEvent = (runId: string, stepId: string, event: AgentEvent) => deps.emit({ type: 'step', runId, stepId, event });

  const begin = (partial: Pick<RunInfo, 'kind' | 'inputs'> & Partial<RunInfo>, plan: Stage[], title: string): RunInfo => {
    const id = newId();
    const now = Date.now();
    stages.set(id, plan);
    titles.set(id, title);
    const created = put({
      id,
      suiteId: DEV_SUITE_ID,
      number: Math.max(0, ...runs.map((run) => run.number)) + 1,
      status: 'running',
      agentId: 'claude',
      mode: 'manual',
      startedAt: now,
      endedAt: null,
      steps: plan.map((stage) => step(stage)),
      gates: [],
      requests: [],
      usage: zeroUsage(0),
      outputs: [],
      feedback: [],
      error: null,
      canResume: false,
      canUndo: false,
      startedBy: 'dashboard',
      record: null,
      ...partial,
    });
    later(0.25, () => void play(id, 0));
    return created;
  };

  const complete = (runId: string, changed: boolean) => {
    const now = Date.now();
    // At most one run can be undone: the latest that changed something.
    for (const run of runs) if (run.canUndo && run.id !== runId) put({ ...run, canUndo: false });
    const current = find(runId);
    put({ ...current, status: 'completed', endedAt: now, usage: zeroUsage(now - current.startedAt), canUndo: changed || current.kind !== 'action', madeChanges: changed });
  };

  const fail = (runId: string, stepId: string, error: string) => {
    const now = Date.now();
    const current = setStep(find(runId), stepId, { status: 'failed', endedAt: now, error });
    put({ ...current, status: 'failed', endedAt: now, error, canResume: true, usage: zeroUsage(now - current.startedAt) });
  };

  /** Plays the run from stage `index`: a gate waits, simulated work takes a few beats, real work runs. */
  async function play(runId: string, index: number): Promise<void> {
    const run = runs.find((item) => item.id === runId);
    if (!run || !ACTIVE.has(run.status)) return;
    const stage = stages.get(runId)?.[index];
    if (!stage) return complete(runId, run.madeChanges ?? false);
    const gate = run.gates.find((item) => item.stepId === stage.gateId);
    if (stage.gate && !gate) {
      const waiting: GateState = { stepId: stage.gateId, spec: stage.gate, state: 'pending', comment: null, decidedAt: null, byDashboard: false, estimate: null };
      put({ ...setStep(run, stage.id, { status: 'waiting', waitingFor: stage.gate.label ?? 'approval' }), status: 'waiting', gates: [...run.gates, waiting] });
      resumers.set(runId, () => void play(runId, index));
      deps.log({ type: 'gate', target: stage.target, kind: stage.gate.kind, label: stage.gate.label, state: 'waiting', runId });
      deps.gatesChanged(pending());
      return;
    }
    if (gate && gate.state !== 'approved') return;
    const startedAt = Date.now();
    put({ ...setStep(run, stage.id, { status: 'running', startedAt, waitingFor: null }), status: 'running' });
    if (stage.work) {
      const result = await stage.work(find(runId), gate?.state === 'approved');
      if (!ACTIVE.has(find(runId).status)) return;
      if (!result.ok) return fail(runId, stage.id, result.error ?? 'The action failed.');
      const done = setStep(find(runId), stage.id, { status: 'done', endedAt: Date.now(), summary: result.summary, usage: zeroUsage(Date.now() - startedAt) });
      put({ ...done, madeChanges: (done.madeChanges ?? false) || result.changed });
      return play(runId, index + 1);
    }
    const tool = (title: string, status: 'running' | 'done') => agentEvent(runId, stage.id, { type: 'tool', id: `${stage.id}-${title}`, name: 'Simulated', kind: 'other', title, status });
    later(0.5, () => tool(`${stage.agent}: reading the brief`, 'running'));
    later(1.5, () => tool(`${stage.agent}: reading the brief`, 'done'));
    later(2, () => agentEvent(runId, stage.id, { type: 'text', delta: `${SIMULATED} In the app, ${stage.agent} works here.` }));
    later(3, () => {
      if (!ACTIVE.has(find(runId).status)) return;
      agentEvent(runId, stage.id, { type: 'turnEnd', status: 'completed', error: null });
      put(setStep(find(runId), stage.id, { status: 'done', endedAt: Date.now(), summary: SIMULATED, usage: zeroUsage(Date.now() - startedAt) }));
      void play(runId, index + 1);
    });
  }

  const agentStage = (suite: Suite, agent: string): Stage => {
    const file = suite.agents.find((item) => item.name === agent);
    const gate = safetyOf(suite).gate(`agent:${agent}`);
    return { id: agent, agent, title: file?.description ? `${agent}: ${file.description}` : agent, gate, gateId: agent, target: agent, work: null };
  };

  const workflowStages = (suite: Suite, workflow: string): Stage[] => {
    const found = suite.workflows.find((item) => item.id === workflow);
    const agents = found?.agents ?? [];
    return agents.length > 0 ? agents.map((agent) => agentStage(suite, agent)) : [{ id: 'orchestrator', agent: 'orchestrator', title: found?.title ?? workflow, gate: null, gateId: 'orchestrator', target: 'orchestrator', work: null }];
  };

  return {
    ids: () => runs.map((run) => run.id),
    list: (limit = 50) => runs.slice(0, limit),
    get: find,
    pending,

    startWorkflow({ workflow = 'default', inputs, record }: { workflow?: string; inputs: InputValues; record?: RecordLink }): RunInfo {
      const suite = deps.suite();
      const title = suite.workflows.find((item) => item.id === workflow)?.title ?? workflow;
      return begin({ kind: 'suite', workflow, inputs, record: record ?? null }, workflowStages(suite, workflow), title);
    },

    startTask(params: { title: string; prompt: string; agents?: string[]; maxTurns?: number; inputs?: InputValues; record?: RecordLink }): RunInfo {
      const stage: Stage = { id: 'task', agent: 'task', title: params.title, gate: null, gateId: 'task', target: 'task', work: null };
      return begin(
        {
          kind: 'task',
          inputs: params.inputs ?? {},
          record: params.record ?? null,
          task: { title: params.title, instruction: params.prompt, agents: params.agents ?? null, tier: null, maxTurns: params.maxTurns ?? null },
        },
        [stage],
        params.title,
      );
    },

    startAction({ name, title, gate, inputs, record, work }: { name: string; title: string; gate: GateSpec | null; inputs: InputValues; record?: RecordLink | null; work: StageWork }): RunInfo {
      const stage: Stage = { id: 'action', agent: 'action', title, gate, gateId: `action:${name}#1`, target: `action:${name}`, work };
      return begin({ kind: 'action', action: { name, title }, inputs, record: record ?? null }, [stage], title);
    },

    decide(runId: string, stepId: string, decision: 'approve' | 'reject', comment: string | undefined, by: 'host' | 'dashboard'): RunInfo {
      const current = find(runId);
      const gate = current.gates.find((item) => item.stepId === stepId && item.state === 'pending');
      if (!gate) throw new Error("that step isn't waiting for approval.");
      const state = decision === 'approve' ? ('approved' as const) : ('rejected' as const);
      const gates = current.gates.map((item) => (item === gate ? { ...item, state, comment: comment ?? null, decidedAt: Date.now(), byDashboard: by === 'dashboard', decidedBy: by } : item));
      const stage = stages.get(runId)?.find((item) => item.gateId === stepId);
      deps.log({ type: 'gate', target: stage?.target ?? stepId, kind: gate.spec.kind, label: gate.spec.label, state, runId });
      let next: RunInfo;
      if (decision === 'reject') {
        resumers.delete(runId);
        const label = gate.spec.label ?? stage?.title ?? stepId;
        const stopped = stage ? setStep({ ...current, gates }, stage.id, { status: 'stopped' }) : { ...current, gates };
        next = put({ ...stopped, status: 'stopped', endedAt: Date.now(), error: `Rejected at “${label}”${comment ? `: ${comment}` : ''}` });
      } else {
        next = put({ ...current, gates, status: 'running' });
        const resume = resumers.get(runId);
        resumers.delete(runId);
        if (resume) later(0.25, resume);
      }
      deps.gatesChanged(pending());
      return next;
    },

    stop(runId: string): RunInfo {
      const current = find(runId);
      if (!ACTIVE.has(current.status)) return current;
      resumers.delete(runId);
      const steps = current.steps.map((item) => (item.status === 'running' || item.status === 'waiting' ? { ...item, status: 'stopped' as const } : item));
      const stopped = put({ ...current, steps, status: 'stopped', endedAt: Date.now(), canResume: true });
      deps.gatesChanged(pending());
      return stopped;
    },

    resume(runId: string): RunInfo {
      const current = find(runId);
      if (ACTIVE.has(current.status)) return current;
      if (current.status === 'completed' || current.status === 'undone') throw new Error('That run already ended; start a new one.');
      const plan = stages.get(runId) ?? [];
      const from = Math.max(0, plan.findIndex((stage) => current.steps.find((item) => item.id === stage.id)?.status !== 'done'));
      const resumed = put({ ...current, status: 'running', canResume: false, error: null, endedAt: null });
      later(0.25, () => void play(runId, from));
      return resumed;
    },

    answer(runId: string, requestId: string): void {
      const current = find(runId);
      put({ ...current, requests: current.requests.filter((request) => request.requestId !== requestId) });
    },

    feedback(runId: string, verdict: FeedbackVerdict, comment: string | null): RunInfo {
      const current = find(runId);
      return put({ ...current, feedback: [...current.feedback, { verdict, comment, at: Date.now(), by: 'dashboard' }] });
    },

    undo(): RunInfo {
      const last = runs.find((run) => run.canUndo);
      if (!last) throw new Error('There is no run to undo.');
      deps.removeRunLogs(last);
      return put({ ...last, status: 'undone', canUndo: false });
    },

    estimate(workflow = 'default'): StepEstimate[] {
      return workflowStages(deps.suite(), workflow).map((stage) => ({
        stepId: stage.id,
        estimate: { basis: 'none', runs: 0, costUsd: null, tokens: null, durationMs: null },
        price: stage.gate?.cost ?? null,
      }));
    },

    setOutcome(runId: string, values: OutcomeValues): RunInfo {
      const current = find(runId);
      const outcome = { ...(current.outcome ?? {}) };
      for (const [id, value] of Object.entries(values)) {
        if (value === null) delete outcome[id];
        else outcome[id] = value;
      }
      return put({ ...current, outcome: Object.keys(outcome).length > 0 ? outcome : null });
    },

    dispose(): void {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      resumers.clear();
    },
  };
}

export type Runs = ReturnType<typeof createRuns>;
