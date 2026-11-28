import { join } from 'node:path';
import { ONE_STEP_ID, parseResultLine, readAppFiles, taskPrompt, type Pipeline, type RunRecord, type StepResult } from '@dashagent/pipeline';
import type { AgentId, RouteInfo, Usage } from '@dashagent/types';
import { skippedNames } from '../pipelines/requirements';
import { readSetup } from '../pipelines/setup';
import type { PipelineEntry } from '../pipelines/store';
import type { Work } from '../routing';
import { taskWork } from '../routing/work';
import { promptContextFor } from '../user-context';
import { oneStepVersion, removeResult, runDir, saveResult } from './files';
import { detectionOf, type Live, type RunKit } from './kit';
import type { RunOutcome } from './loop';
import { otherRunsOf } from './others';
import { callScript } from './script-call';
import { runSession, turnError } from './step';

/**
 * One-step runs (M5): a one-off agent task (`runs.task` without subagents) or a script (`runs.script`). Each is a normal
 * run with one step, so history, cost, the checkpoint commit, undo and Stop work as for pipeline runs. M5b: a script
 * meets its gate and the mode's card, and a task's session gets no reserved key or server.
 */

interface Begun {
  stepId: string;
  startedAt: number;
}

/** Clears an earlier attempt's result (a resumed run) and shows the step as running. */
function begin(kit: RunKit, record: RunRecord, state: Live, stepId: string): Begun {
  removeResult(kit.dataDir, record.pipelineId, record.id, stepId);
  kit.history.resultsOf(record).delete(stepId);
  const startedAt = kit.now();
  state.active.set(stepId, { startedAt, waitingFor: null });
  kit.emitRun(record);
  return { stepId, startedAt };
}

function saveStep(
  kit: RunKit,
  record: RunRecord,
  { stepId, startedAt }: Begun,
  result: { ok: boolean; summary: string | null; error: string | null; usage: Omit<Usage, 'durationMs'>; model: string | null; agentId?: AgentId; route: RouteInfo | null },
): void {
  const endedAt = kit.now();
  const step: StepResult & { route: RouteInfo | null } = {
    version: 1,
    stepId,
    agent: stepId,
    ok: result.ok,
    summary: result.summary,
    error: result.error,
    outputs: [],
    usage: { ...result.usage, durationMs: endedAt - startedAt },
    agentId: result.agentId ?? record.agentId,
    model: result.model,
    stepVersion: oneStepVersion(record.kind === 'script' ? 'script' : 'task'),
    startedAt,
    endedAt,
    route: result.route,
  };
  saveResult(kit.dataDir, record.pipelineId, record.id, step);
  kit.history.resultsOf(record).set(stepId, step);
}

/** What a one-step task run asks of routing. */
export function taskRunWork(record: RunRecord, item: PipelineEntry, pipeline: Pipeline): Work {
  const task = record.task;
  return taskWork({ pipeline, pipelineId: record.pipelineId, agentId: item.settings.agentId, mode: record.mode, title: task?.title ?? '', instruction: task?.prompt ?? '', tier: task?.tier ?? null });
}

export async function driveTask(kit: RunKit, record: RunRecord, state: Live, pipeline: Pipeline, item: PipelineEntry): Promise<RunOutcome> {
  const task = record.task;
  if (!task) throw new Error('This task run has no task.');
  if (state.abort.signal.aborted) return 'stopped';
  const { registry, routing } = kit.context;
  // M6b: a task routes at its own fresh session, like a step (checked before it clears its last result).
  const work = taskRunWork(record, item, pipeline);
  const route = await routing.pick(work);
  await detectionOf(registry, route.agentId);
  const begun = begin(kit, record, state, ONE_STEP_ID.task);
  try {
    const setup = readSetup(kit.dataDir, record.pipelineId);
    const row = record.record ? { ...record.record, fields: await kit.records.rowOf(record.pipelineId, record.record) } : null;
    const turn = await runSession(kit, {
      record,
      state,
      stepId: begun.stepId,
      work,
      route,
      item,
      pipeline,
      setup,
      // A one-step task is nobody's owner: it gets no reserved key or server.
      holder: { kind: 'task' },
      cleared: false,
      prompt: taskPrompt({ pipeline, task, setup: setup.values, skipped: skippedNames(pipeline.declares, setup), appFiles: readAppFiles(item.folder), context: promptContextFor(kit.dataDir, item.folder), inputs: record.inputs, row, otherRuns: otherRunsOf(kit, record, pipeline) }),
      label: `${pipeline.name} · ${task.title}`,
      kind: 'step',
      retry: true,
    });
    if (state.abort.signal.aborted) return 'stopped';
    const error = turnError(turn);
    saveStep(kit, record, begun, {
      ok: error === null,
      summary: parseResultLine(turn.text)?.summary || null,
      error,
      usage: turn.usage,
      agentId: turn.route.agentId,
      model: turn.route.model ?? turn.reportedModel,
      route: turn.route,
    });
    return { ok: error === null, error };
  } finally {
    state.active.delete(begun.stepId);
    kit.emitRun(record);
  }
}

export async function driveScript(kit: RunKit, record: RunRecord, state: Live, pipeline: Pipeline, item: PipelineEntry): Promise<RunOutcome> {
  const script = record.script;
  if (!script) throw new Error('This script run has no script.');
  if (state.abort.signal.aborted) return 'stopped';
  const begun = begin(kit, record, state, ONE_STEP_ID.script);
  const none = { inputTokens: null, outputTokens: null, costUsd: null };
  try {
    const call = await callScript(
      kit,
      { record, state, pipeline, item },
      { ref: script.path, args: script.args, stepId: begun.stepId, gateId: null, logFile: join(runDir(kit.dataDir, record.pipelineId, record.id), 'script.log') },
    );
    if (call.status === 'stopped') return 'stopped';
    if (call.status === 'rejected' || call.status === 'declined') {
      record.error = call.error;
      return 'rejected';
    }
    const ok = call.status === 'ok';
    saveStep(kit, record, begun, { ok, summary: call.summary, error: call.error, usage: none, model: null, route: null });
    return { ok, error: call.error };
  } finally {
    state.active.delete(begun.stepId);
    kit.emitRun(record);
  }
}
