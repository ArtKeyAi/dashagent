import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  estimateStep,
  loadPipeline,
  ONE_STEP_ID,
  runFlags,
  runOutputs,
  runStatus,
  runSteps,
  stepVersion,
  sumUsage,
  type Pipeline,
  type RunRecord,
} from '@dashagent/pipeline';
import { DEFAULT_WORKFLOW, type CostEstimate, type RouteInfo, type RunInfo, type RunStep } from '@dashagent/types';
import type { ServiceContext } from '../context';
import type { ChangedFile, Checkpoints } from '../pipelines/checkpoints';
import type { PipelineEntry } from '../pipelines/store';
import { stepWork } from '../routing/work';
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
  entry: (pipelineId: string) => PipelineEntry;
  history: History;
  live: Map<string, Live>;
}) {
  const changedCache = new Map<string, ChangedFile[]>();
  const emits = new Map<string, Promise<void>>();

  async function pipelineOf(pipelineId: string): Promise<Pipeline | null> {
    try {
      const loaded = await loadPipeline(entry(pipelineId).folder);
      return loaded.ok ? loaded.pipeline : null;
    } catch {
      return null;
    }
  }

  /**
   * An agent step's expected usage on the agent and model it would route to now (M6b); `steps` is the workflow's (the
   * top-level steps by default). A script step has none.
   */
  async function estimateFor(pipeline: Pipeline | null, pipelineId: string, stepId: string, workflow: string, steps = pipeline?.steps): Promise<CostEstimate> {
    const none: CostEstimate = { basis: 'none', runs: 0, costUsd: null, tokens: null, durationMs: null };
    const step = steps?.find((item) => item.id === stepId && !item.script);
    const agent = pipeline?.agents.find((item) => item.name === step?.agent);
    if (!pipeline || !step || !agent) return none;
    let settings: PipelineEntry['settings'] | null = null;
    try {
      settings = entry(pipelineId).settings;
    } catch {
      return none;
    }
    const work = stepWork({ pipeline, pipelineId, agentId: settings.agentId, mode: settings.mode, step, workflow });
    const route = await context.routing.pick(work).catch(() => null);
    if (!route) return none;
    const { agentId, model } = route;
    const version = stepVersion({ pipeline, step, agent, agentId, model });
    return estimateStep(history.samples(), { pipelineId, stepId, stepVersion: version, agentId, model });
  }

  /**
   * Where each step runs (M6b `RunStep.route`): a finished step's saved route, a running one's live route, null for a
   * script. A step that hasn't started has none yet.
   */
  function withRoutes(record: RunRecord, steps: RunStep[], state: Live | null, isScript: (stepId: string) => boolean): RunStep[] {
    const done = history.resultsOf(record);
    return steps.map((step) => {
      if (isScript(step.id)) return { ...step, route: null };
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

  async function info(record: RunRecord, loaded?: Pipeline | null): Promise<RunInfo> {
    const pipeline = loaded === undefined ? await pipelineOf(record.pipelineId) : loaded;
    const state = live.get(record.id) ?? null;
    const done = history.resultsOf(record);
    let item: PipelineEntry | null = null;
    try {
      item = entry(record.pipelineId);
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
    // A task or a script declares no outputs; it lists the files it changed.
    const declared =
      record.kind !== 'pipeline'
        ? []
        : record.plan.flatMap((step) =>
            record.runner === 'steps'
              ? (pipeline?.steps.find((candidate) => candidate.id === step.id)?.outputs ?? [])
              : (done.get(step.id)?.outputs ?? []),
          );
    // A one-step run's step shows the task or the script; a subagent's turn or a script step shows what it is.
    const title = (agent: string) =>
      (record.kind === 'task' && agent === ONE_STEP_ID.task && record.task ? record.task.title : null) ??
      (record.kind === 'script' && agent === ONE_STEP_ID.script && record.script ? record.script.path : null) ??
      pipeline?.agents.find((candidate) => candidate.name === agent)?.description ??
      pipeline?.scripts.find((script) => script.name === agent)?.title ??
      agent;
    const messages = history.messagesOf(record);
    const workflowSteps = pipeline?.workflows.find((workflow) => workflow.id === record.workflow)?.steps ?? pipeline?.steps;
    const changed = item ? await changedFiles(record, checkpointsOf(context.dataDir, item)) : [];
    const folder = item?.folder ?? null;
    const isScript = (stepId: string) =>
      record.kind === 'script' || (record.runner === 'steps' && !!workflowSteps?.find((step) => step.id === stepId)?.script);

    return {
      id: record.id,
      pipelineId: record.pipelineId,
      kind: record.kind,
      number: record.number,
      status: runStatus(record, view),
      runner: record.runner,
      agentId: record.agentId,
      mode: record.mode,
      inputs: record.inputs,
      startedAt: record.startedAt,
      endedAt: record.endedAt,
      steps: withRoutes(record, runSteps(record, done, view, title), state, isScript),
      gates: await Promise.all(
        record.gates.map(async (gate) => ({
          ...gate,
          byDashboard: gate.byDashboard ?? false,
          decidedBy: gate.decidedBy === 'schedule' ? null : (gate.decidedBy ?? null),
          estimate: await estimateFor(pipeline, record.pipelineId, gate.stepId, record.workflow ?? DEFAULT_WORKFLOW, workflowSteps),
        })),
      ),
      requests: view?.requests ?? [],
      usage: sumUsage(done.values()),
      outputs: runOutputs(declared, changed, (path) => folder !== null && existsSync(join(folder, path))),
      feedback: record.feedback,
      error: record.error,
      ...runFlags(record, history.latest(record.pipelineId)?.id === record.id, state !== null),
      workflow: record.workflow ?? null,
      task: record.task
        ? { title: record.task.title, instruction: record.task.prompt, agents: record.task.agents ?? null, tier: record.task.tier, maxTurns: record.task.maxTurns ?? null }
        : null,
      script: record.script ?? null,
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
        context.emit({ name: 'runs.event', payload: { runId: record.id, pipelineId: record.pipelineId, event: { type: 'run', run } } });
      })
      .catch((error: unknown) => console.error(`[orchestrator] Couldn't send run ${record.id}:`, error));
    emits.set(record.id, next);
  }

  return {
    info,
    emitRun,
    estimateFor,
    pipelineOf,
    /** Resolves once every run state queued so far has been sent. */
    settled: () => Promise.all(emits.values()).then(() => {}),
  };
}

export type RunView = ReturnType<typeof createRunView>;
