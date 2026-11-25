import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  estimateStep,
  loadPipeline,
  runFlags,
  runOutputs,
  runStatus,
  runSteps,
  stepVersion,
  sumUsage,
  type Pipeline,
  type RunRecord,
} from '@dashagent/pipeline';
import type { AgentId, CostEstimate, RunInfo } from '@dashagent/types';
import type { ServiceContext } from '../context';
import type { ChangedFile, Checkpoints } from '../pipelines/checkpoints';
import type { PipelineEntry } from '../pipelines/store';
import type { History } from './history';
import { checkpointsOf, tierModel, type Live } from './kit';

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

  function estimateFor(pipeline: Pipeline | null, pipelineId: string, stepId: string, agentId: AgentId | null): CostEstimate {
    const none: CostEstimate = { basis: 'none', runs: 0, costUsd: null, tokens: null, durationMs: null };
    const step = pipeline?.steps.find((item) => item.id === stepId);
    const agent = pipeline?.agents.find((item) => item.name === step?.agent);
    if (!pipeline || !step || !agent || !agentId) return none;
    const model = tierModel(context.registry, agentId, step.tier);
    const version = stepVersion({ pipeline, step, agent, agentId, model });
    return estimateStep(history.samples(), { pipelineId, stepId, stepVersion: version, agentId, model });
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
          stepId: state.step?.stepId ?? null,
          stepStartedAt: state.step?.startedAt ?? null,
          waitingFor: state.step?.waitingFor ?? null,
          requests: state.requests.map(({ request }) => request),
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
    const title = (agent: string) =>
      record.task?.title ?? record.script?.path ?? pipeline?.agents.find((candidate) => candidate.name === agent)?.description ?? agent;
    const changed = item ? await changedFiles(record, checkpointsOf(context.dataDir, item)) : [];
    const folder = item?.folder ?? null;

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
      steps: runSteps(record, done, view, title),
      gates: record.gates.map((gate) => ({ ...gate, byDashboard: gate.byDashboard ?? false, estimate: estimateFor(pipeline, record.pipelineId, gate.stepId, record.agentId) })),
      requests: view?.requests ?? [],
      usage: sumUsage(done.values()),
      outputs: runOutputs(declared, changed, (path) => folder !== null && existsSync(join(folder, path))),
      feedback: record.feedback,
      error: record.error,
      ...runFlags(record, history.latest(record.pipelineId)?.id === record.id, state !== null),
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
