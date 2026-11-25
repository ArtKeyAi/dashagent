import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { ONE_STEP_ID, parseResultLine, readAppFiles, taskPrompt, type Pipeline, type RunRecord, type StepResult } from '@dashagent/pipeline';
import type { Usage } from '@dashagent/types';
import { readSetup } from '../pipelines/setup';
import type { PipelineEntry } from '../pipelines/store';
import { oneStepVersion, removeResult, runDir, saveResult } from './files';
import { declaredKeyValues } from './keys';
import { detectionOf, tierModel, type Live, type RunKit } from './kit';
import type { RunOutcome } from './loop';
import { runScript, scriptEnv, scriptFile } from './script';
import { runSession, turnError } from './step';

/**
 * One-step runs (M5): a one-off agent task (`runs.task`) or a script (`runs.script`). Each is a normal run with one
 * step, so history, cost, the checkpoint commit, undo and Stop work as for pipeline runs. No gates apply.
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
  state.step = { stepId, startedAt, waitingFor: null };
  kit.emitRun(record);
  return { stepId, startedAt };
}

function saveStep(
  kit: RunKit,
  record: RunRecord,
  { stepId, startedAt }: Begun,
  result: { ok: boolean; summary: string | null; error: string | null; usage: Omit<Usage, 'durationMs'>; model: string | null },
): void {
  const endedAt = kit.now();
  const step: StepResult = {
    version: 1,
    stepId,
    agent: stepId,
    ok: result.ok,
    summary: result.summary,
    error: result.error,
    outputs: [],
    usage: { ...result.usage, durationMs: endedAt - startedAt },
    agentId: record.agentId,
    model: result.model,
    stepVersion: oneStepVersion(record.kind === 'script' ? 'script' : 'task'),
    startedAt,
    endedAt,
  };
  saveResult(kit.dataDir, record.pipelineId, record.id, step);
  kit.history.resultsOf(record).set(stepId, step);
}

export async function driveTask(kit: RunKit, record: RunRecord, state: Live, pipeline: Pipeline, item: PipelineEntry): Promise<RunOutcome> {
  const task = record.task;
  if (!task) throw new Error('This task run has no task.');
  if (state.abort.signal.aborted) return 'stopped';
  const { registry } = kit.context;
  const { agentId } = record;
  const detection = await detectionOf(registry, agentId);
  const model = tierModel(registry, agentId, task.tier);
  const begun = begin(kit, record, state, ONE_STEP_ID.task);
  try {
    const setup = readSetup(kit.dataDir, record.pipelineId);
    const turn = await runSession(kit, {
      record,
      state,
      stepId: begun.stepId,
      agentId,
      detection,
      folder: item.folder,
      declares: pipeline.declares,
      setup,
      model,
      prompt: taskPrompt({ pipeline, task, setup: setup.values, appFiles: readAppFiles(item.folder) }),
      label: `${pipeline.name} · ${task.title}`,
      kind: 'step',
    });
    if (state.abort.signal.aborted) return 'stopped';
    const error = turnError(turn);
    saveStep(kit, record, begun, {
      ok: error === null,
      summary: parseResultLine(turn.text)?.summary || null,
      error,
      usage: turn.usage,
      model: model ?? turn.reportedModel,
    });
    return { ok: error === null, error };
  } finally {
    state.step = null;
    kit.emitRun(record);
  }
}

export async function driveScript(kit: RunKit, record: RunRecord, state: Live, pipeline: Pipeline, item: PipelineEntry): Promise<RunOutcome> {
  const script = record.script;
  if (!script) throw new Error('This script run has no script.');
  const { signal } = state.abort;
  if (signal.aborted) return 'stopped';
  const begun = begin(kit, record, state, ONE_STEP_ID.script);
  const none = { inputTokens: null, outputTokens: null, costUsd: null };
  const fail = (error: string) => {
    saveStep(kit, record, begun, { ok: false, summary: null, error, usage: none, model: null });
    return { ok: false, error };
  };
  try {
    // Checked again now: the file may have changed or gone since the run was asked for.
    let file: string;
    try {
      file = scriptFile(item.folder, script.path);
    } catch (error) {
      return fail((error as Error).message);
    }
    const keys = await declaredKeyValues(pipeline.declares, readSetup(kit.dataDir, record.pipelineId), kit.context.keychain);
    if (keys.problems.length > 0) return fail(`The script can't start: ${keys.problems.join(' ')}`);
    const folder = realpathSync.native(item.folder);
    const result = await runScript({
      folder,
      file,
      args: script.args,
      env: scriptEnv({ folder, keys: keys.values, hasBin: pipeline.declares.hasBin }),
      logFile: join(runDir(kit.dataDir, record.pipelineId, record.id), 'script.log'),
      signal,
      // Output streams like an agent's text, so the run's card and the dashboard's stages show it live.
      onOutput: (delta) =>
        kit.context.emit({
          name: 'runs.event',
          payload: { runId: record.id, pipelineId: record.pipelineId, event: { type: 'agent', stepId: begun.stepId, event: { type: 'text', delta } } },
        }),
    });
    if (result.stopped || signal.aborted) return 'stopped';
    saveStep(kit, record, begun, { ok: result.ok, summary: result.summary, error: result.error, usage: none, model: null });
    return { ok: result.ok, error: result.error };
  } finally {
    state.step = null;
    kit.emitRun(record);
  }
}
