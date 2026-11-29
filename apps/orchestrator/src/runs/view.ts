import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  estimateStep,
  loadSuite,
  ONE_STEP_ID,
  runFlags,
  runOutputs,
  runStatus,
  runSteps,
  stepVersion,
  sumUsage,
  type Suite,
  type RunRecord,
} from '@dashagent/suite';
import type { CostEstimate, RouteInfo, RunInfo, RunStep } from '@dashagent/types';
import type { ServiceContext } from '../context';
import type { ChangedFile, Checkpoints } from '../suites/checkpoints';
import type { SuiteEntry } from '../suites/store';
import { subagentWork } from '../routing/work';
import type { RoutedResult } from './files';
import type { History } from './history';
import { checkpointsOf, type Live } from './kit';

/** The latest messages a run shows (M5b), each cut to a length a card can show; the whole log stays on disk. */
const MESSAGES_SHOWN = 200;
const MESSAGE_SHOWN = 4_000;
const clip = (text: string) => (text.length > MESSAGE_SHOWN ? `${text.slice(0, MESSAGE_SHOWN)}…` : text);

/** How a run looks to the app (`RunInfo`), and sending it in order as it changes. */
export function createRunView({
  context,
  entry,
  history,
  live,
}: {
  context: ServiceContext;
  entry: (suiteId: string) => SuiteEntry;
  history: History;
  live: Map<string, Live>;
}) {
  const changedCache = new Map<string, ChangedFile[]>();
  const emits = new Map<string, Promise<void>>();

  async function suiteOf(suiteId: string): Promise<Suite | null> {
    try {
      const loaded = await loadSuite(entry(suiteId).folder);
      return loaded.ok ? loaded.suite : null;
    } catch {
      return null;
    }
  }

  /**
   * A gated subagent's expected turn usage on the agent and model it would route to now (M6b), from the gate's id
   * (`agent:<name>`). Other gates have none. M6d: task 4 re-keys estimates to workflows and actions.
   */
  async function estimateFor(suite: Suite | null, suiteId: string, gateId: string): Promise<CostEstimate> {
    const none: CostEstimate = { basis: 'none', runs: 0, costUsd: null, tokens: null, durationMs: null };
    const name = /^agent:(.+)$/.exec(gateId)?.[1];
    const agent = suite?.agents.find((item) => item.name === name);
    if (!suite || !agent) return none;
    let settings: SuiteEntry['settings'] | null = null;
    try {
      settings = entry(suiteId).settings;
    } catch {
      return none;
    }
    const work = subagentWork({ suite, suiteId, agentId: settings.agentId, mode: settings.mode, agent: agent.name });
    const route = await context.routing.pick(work).catch(() => null);
    if (!route) return none;
    const { agentId, model } = route;
    const version = stepVersion({ suite, agent, agentId, model });
    return estimateStep(history.samples(), { suiteId, stepId: agent.name, stepVersion: version, agentId, model });
  }

  /**
   * Where each step runs (M6b `RunStep.route`): a finished step's saved route, a running one's live route, null for an
   * action run's step. A step that hasn't started has none yet.
   */
  function withRoutes(record: RunRecord, steps: RunStep[], state: Live | null): RunStep[] {
    const done = history.resultsOf(record);
    return steps.map((step) => {
      if (record.kind === 'action') return { ...step, route: null };
      const saved = (done.get(step.id) as RoutedResult | undefined)?.route ?? undefined;
      const active = step.status === 'running' || step.status === 'waiting';
      const route: RouteInfo | undefined = active ? (state?.routes.get(step.id) ?? saved) : saved;
      return route ? { ...step, route } : step;
    });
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

  async function info(record: RunRecord, loaded?: Suite | null): Promise<RunInfo> {
    const suite = loaded === undefined ? await suiteOf(record.suiteId) : loaded;
    const state = live.get(record.id) ?? null;
    const done = history.resultsOf(record);
    let item: SuiteEntry | null = null;
    try {
      item = entry(record.suiteId);
    } catch {
      item = null;
    }

    const view = state
      ? {
          active: [...state.active].map(([stepId, step]) => ({ stepId, ...step })),
          requests: state.requests.map(({ request }) => request),
          inFlight: [...state.steps.keys()],
        }
      : null;
    // M6d: no run declares outputs per step; it lists the files it changed (task 1 adds bundles and `outputs:`).
    const declared: string[] = [];
    // A solo run's step shows its task or workflow, an action run's its action; a subagent's turn shows the subagent.
    const workflowTitle = suite?.workflows.find((workflow) => workflow.id === record.workflow)?.title ?? null;
    const title = (agent: string) =>
      (agent === ONE_STEP_ID.task ? (record.task?.title ?? workflowTitle) : null) ??
      (record.kind === 'action' && agent === ONE_STEP_ID.action && record.action ? (suite?.actions.find((action) => action.name === record.action!.name)?.title ?? record.action.name) : null) ??
      suite?.agents.find((candidate) => candidate.name === agent)?.description ??
      agent;
    const messages = history.messagesOf(record);
    const changed = item ? await changedFiles(record, checkpointsOf(context.dataDir, item)) : [];
    const folder = item?.folder ?? null;

    return {
      id: record.id,
      suiteId: record.suiteId,
      kind: record.kind,
      number: record.number,
      status: runStatus(record, view),
      agentId: record.agentId,
      mode: record.mode,
      inputs: record.inputs,
      startedAt: record.startedAt,
      endedAt: record.endedAt,
      steps: withRoutes(record, runSteps(record, done, view, title), state),
      gates: await Promise.all(
        record.gates.map(async (gate) => ({
          ...gate,
          byDashboard: gate.byDashboard ?? false,
          decidedBy: gate.decidedBy === 'schedule' ? null : (gate.decidedBy ?? null),
          estimate: await estimateFor(suite, record.suiteId, gate.stepId),
        })),
      ),
      requests: view?.requests ?? [],
      usage: sumUsage(done.values()),
      outputs: runOutputs(declared, changed, (path) => folder !== null && existsSync(join(folder, path))),
      feedback: record.feedback,
      error: record.error,
      ...runFlags(record, history.latest(record.suiteId)?.id === record.id, state !== null),
      workflow: record.workflow ?? null,
      task: record.task
        ? { title: record.task.title, instruction: record.task.prompt, agents: record.task.agents ?? null, tier: record.task.tier, maxTurns: record.task.maxTurns ?? null }
        : null,
      action: record.action ?? null,
      record: record.record ?? null,
      startedBy: record.startedBy ?? null,
      messages: messages.slice(-MESSAGES_SHOWN).map((message) => ({ ...message, text: clip(message.text) })),
      messageCount: messages.length,
      agentsUsed: record.agentsUsed ?? [],
      turns: record.turns ?? null,
      actions: record.actions ?? [],
      overlapped: (record.overlappedWith?.length ?? 0) > 0,
      preApproved: record.preApproved ?? null,
      scheduleId: record.scheduleId ?? null,
      held: record.held ?? null,
      outcome: record.outcome ?? null,
    };
  }

  /** Sends the run's state, in order: building it can wait on git. */
  function emitRun(record: RunRecord): void {
    const next = (emits.get(record.id) ?? Promise.resolve())
      .then(async () => {
        const run = await info(record);
        context.emit({ name: 'runs.event', payload: { runId: record.id, suiteId: record.suiteId, event: { type: 'run', run } } });
      })
      .catch((error: unknown) => console.error(`[orchestrator] Couldn't send run ${record.id}:`, error));
    emits.set(record.id, next);
  }

  return {
    info,
    emitRun,
    estimateFor,
    suiteOf,
    /** Resolves once every run state queued so far has been sent. */
    settled: () => Promise.all(emits.values()).then(() => {}),
  };
}

export type RunView = ReturnType<typeof createRunView>;
