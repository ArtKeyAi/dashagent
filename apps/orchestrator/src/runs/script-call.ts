import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import {
  DEFAULT_SCRIPT_TIMEOUT_S,
  loadPipeline,
  parseRecordsOut,
  scriptOf,
  targetKey,
  withheldFor,
  type EffectiveSafety,
  type Pipeline,
  type PipelineScript,
  type PipelineStep,
  type RunRecord,
  type StepResult,
} from '@dashagent/pipeline';
import { z } from 'zod';
import { inputSchema, type BridgeTool } from '../bridge';
import { scrub } from '../dashboards/secrets';
import { effectiveFor } from '../pipelines/safety';
import { readSetup } from '../pipelines/setup';
import type { PipelineEntry } from '../pipelines/store';
import type { StepOutcome } from './coordinator';
import { oneStepVersion, removeResult, runDir, saveResult } from './files';
import { approvesAll, askCard, cleared, nextScriptGateId, noteAction, noteAllowed, passGate } from './gates';
import { declaredKeyValues } from './keys';
import { trackCall, type Live, type RunKit } from './kit';
import { otherRunsOf } from './others';
import { createReentry } from './reentry';
import { runScript, scriptEnv, scriptFile } from './script';
import { watchWrites } from './writes';

/**
 * Every script a run starts goes through `callScript` (M5b D6, D8): a script step, `runs.script`, and `run_script` from
 * the orchestrator or a subagent. In order: which script it is, its gate (pinned, so it holds however the files
 * changed), a refusal if the gated file changed since it was pinned, the mode's card (Manual and Accept edits; an
 * approved gate already counts as the click), only its own reserved keys, the records files, its timeout, and the
 * scrub of stored key values from what is saved and sent.
 */

export const SCRIPT_CHANGED = 'This script changed since you reviewed it; confirm the change in the app first.';

export interface ScriptContext {
  record: RunRecord;
  state: Live;
  pipeline: Pipeline;
  item: PipelineEntry;
}

export type ScriptCallResult =
  | { status: 'ok' | 'failed'; summary: string | null; error: string | null }
  | { status: 'rejected' | 'declined' | 'stopped' | 'refused'; summary: null; error: string };

const samePath = (a: string, b: string) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);

interface Resolved {
  /** The real file. */
  file: string;
  /** Relative to the folder, with `/`: the declared path, else the real one. */
  path: string;
  /** The declared name, else the path: what gates and reservations know it by. */
  ref: string;
  declared: PipelineScript | null;
}

/** Which script a name or path means. A path matches a declared script in any case on Windows, as the file system does. */
function resolveScript(folder: string, pipeline: Pipeline, ref: string): Resolved {
  let declared = scriptOf(pipeline, ref);
  const file = scriptFile(folder, declared?.path ?? ref.replaceAll('\\', '/'));
  const real = relative(realpathSync.native(folder), file).split(sep).join('/');
  declared ??= pipeline.scripts.find((script) => samePath(script.path, real)) ?? null;
  return { file, path: declared?.path ?? real, ref: declared?.name ?? real, declared };
}

const changed = (effective: EffectiveSafety, path: string) => [...effective.changedScripts].some((item) => samePath(item, path));

/** `{{inputs.<id>}}` in a script step's arguments, filled from the run's inputs. No shell ever sees them. */
export function fillArgs(args: string[], inputs: Record<string, unknown>): string[] {
  return args.map((arg) => arg.replace(/\{\{\s*inputs\.([A-Za-z][A-Za-z0-9_]*)\s*\}\}/g, (_match, id: string) => String(inputs[id] ?? '')));
}

export async function callScript(
  kit: RunKit,
  context: ScriptContext,
  options: {
    ref: string;
    args: string[];
    /** The step it belongs to: its cards and output show there, and its records changes are by it. */
    stepId: string;
    /** A script step's gate is the step's own (asked once per step, as M3); null asks on every call. */
    gateId: string | null;
    logFile: string;
  },
): Promise<ScriptCallResult> {
  const { record, state, item } = context;
  const { args, stepId, logFile } = options;
  const { signal } = state.abort;
  const stopped: ScriptCallResult = { status: 'stopped', summary: null, error: 'The run was stopped.' };
  const refused = (error: string): ScriptCallResult => ({ status: 'refused', summary: null, error });
  if (signal.aborted) return stopped;

  let pipeline = context.pipeline;
  let resolved: Resolved;
  try {
    resolved = resolveScript(item.folder, pipeline, options.ref);
  } catch (error) {
    return refused((error as Error).message);
  }
  const target = targetKey(pipeline, { kind: 'script', ref: resolved.ref });
  let effective = await effectiveFor(kit.dataDir, record.pipelineId, pipeline);
  const spec = effective.gate(target);
  if (spec && changed(effective, resolved.path)) return refused(SCRIPT_CHANGED);

  const gateId = options.gateId ?? nextScriptGateId(record, target.slice('script:'.length));
  const pass = await passGate(kit, record, state, gateId, spec);
  if (pass === 'stopped') return stopped;
  if (pass === 'rejected') {
    const gate = record.gates.find((item) => item.stepId === gateId);
    return { status: 'rejected', summary: null, error: `Rejected at "${spec?.label ?? resolved.path}"${gate?.comment ? `: ${gate.comment.replace(/[.!?]+$/, '')}` : ''}.` };
  }

  const secrets = await kit.secrets.forPipeline(record.pipelineId);
  const command = scrub([resolved.path, ...args].join(' '), secrets);
  if (pass !== 'approved' && record.mode !== 'auto') {
    const card = { title: `Run ${command}`.slice(0, 300), detail: resolved.declared?.title ?? null };
    if (approvesAll(record)) {
      // "Approve everything": the card is answered Allow by code and kept in the run's actions.
      noteAllowed(kit, record, { requestId: `${stepId}:${randomUUID().slice(0, 8)}`, target, ...card }, secrets);
    } else {
      const answer = await askCard(kit, record, state, { type: 'permission', stepId, toolName: 'script', kind: 'execute', ...card, paths: [resolved.path] });
      if (answer === 'stopped') return stopped;
      if (answer.type !== 'permission' || answer.decision !== 'allow') return { status: 'declined', summary: null, error: `You declined to run ${resolved.path}.` };
    }
  }

  // The files may have changed during the waits: read them again right before the script runs.
  const fresh = await loadPipeline(item.folder);
  if (!fresh.ok) return refused(`The pipeline doesn't load: ${fresh.problems.map((problem) => `${problem.file}: ${problem.message}`).join(' ')}`);
  pipeline = fresh.pipeline;
  try {
    resolved = { ...resolveScript(item.folder, pipeline, options.ref), ref: resolved.ref };
  } catch (error) {
    return refused((error as Error).message);
  }
  effective = await effectiveFor(kit.dataDir, record.pipelineId, pipeline);
  if (spec && changed(effective, resolved.path)) return refused(SCRIPT_CHANGED);
  noteAction(kit, record, { gateId, target, spec, pass });

  // Only its own reserved keys, and only once its gate is cleared; never another holder's.
  const reserved = { keys: effective.reservedKeys, servers: effective.reservedServers };
  const withheld = withheldFor(pipeline, reserved, { kind: 'script', ref: resolved.ref }, cleared(record, pass)).keys;
  const keys = await declaredKeyValues(pipeline.declares, readSetup(kit.dataDir, record.pipelineId), kit.context.keychain, withheld);
  if (keys.problems.length > 0) return { status: 'failed', summary: null, error: `The script can't start: ${keys.problems.join(' ')}` };

  const dir = runDir(kit.dataDir, record.pipelineId, record.id);
  const prefix = join(dir, 'records', `${stepId}-${randomUUID().slice(0, 8)}`);
  mkdirSync(join(dir, 'records'), { recursive: true });
  const input = await kit.records.scriptInput(record.pipelineId).catch(() => null);
  const files = input ? { in: `${prefix}-in.json`, out: `${prefix}-out.jsonl` } : null;
  if (files && input) {
    writeFileSync(files.in, input.text, 'utf8');
    writeFileSync(files.out, '', 'utf8');
  }
  // The pipeline's other active runs, as the agents' notes have them (decision 2 after M5b), beside the records files.
  const othersFile = `${prefix}-other-runs.json`;
  writeFileSync(othersFile, `${JSON.stringify(otherRunsOf(kit, record, pipeline), null, 2)}\n`, 'utf8');

  const timeoutS = resolved.declared?.timeoutSeconds ?? DEFAULT_SCRIPT_TIMEOUT_S;
  const control = new AbortController();
  let timedOut = false;
  const stop = () => control.abort();
  signal.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    control.abort();
  }, timeoutS * 1000);
  const folder = realpathSync.native(item.folder);
  const recordsEnv: Record<string, string> = {
    ...(files ? { DASHAGENT_RECORDS_IN: files.in, DASHAGENT_RECORDS_OUT: files.out } : {}),
    DASHAGENT_OTHER_RUNS: othersFile,
  };
  const noteWrites = watchWrites(record.pipelineId, folder);
  let result;
  try {
    result = await runScript({
      folder,
      file: resolved.file,
      args,
      env: scriptEnv({ folder, keys: { ...keys.values, ...recordsEnv }, hasBin: pipeline.declares.hasBin }),
      logFile,
      signal: control.signal,
      // Output streams like an agent's text, so the run's card and the dashboard's stages show it live.
      onOutput: (delta) =>
        kit.context.emit({
          name: 'runs.event',
          payload: { runId: record.id, pipelineId: record.pipelineId, event: { type: 'agent', stepId, event: { type: 'text', delta: scrub(delta, secrets) } } },
        }),
    });
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
    noteWrites();
  }
  // The log keeps no stored key value either.
  if (secrets.length > 0 && existsSync(logFile)) writeFileSync(logFile, scrub(readFileSync(logFile, 'utf8'), secrets), 'utf8');
  const summary = result.summary === null ? null : scrub(result.summary, secrets);
  if (timedOut) return { status: 'failed', summary, error: `The script took longer than ${timeoutS} s and was stopped.` };
  if (result.stopped || signal.aborted) return stopped;
  if (!result.ok) return { status: 'failed', summary, error: result.error === null ? null : scrub(result.error, secrets) };

  if (files && input) {
    const parsed = parseRecordsOut(readFileSync(files.out, 'utf8'), input.specs);
    const skipped = [
      ...parsed.problems.map((problem) => `line ${problem.line}: ${problem.message}`),
      ...(await kit.records.applyChanges(record.pipelineId, parsed.changes, { kind: 'script', runId: record.id, stepId }, { id: record.id, number: record.number })),
    ];
    if (skipped.length > 0) {
      writeFileSync(logFile, `${readFileSync(logFile, 'utf8')}\n[Records] ${skipped.length} ${skipped.length === 1 ? 'change was' : 'changes were'} skipped:\n${skipped.join('\n')}\n`, 'utf8');
      const note = `${skipped.length} record ${skipped.length === 1 ? 'change' : 'changes'} skipped (see the log)`;
      return { status: 'ok', summary: summary ? `${summary} (${note})` : note, error: null };
    }
  }
  return { status: 'ok', summary, error: null };
}

/** A steps workflow's script step: one call, its gate the step's own, its result saved like an agent step's. */
export async function runScriptStep(kit: RunKit, context: ScriptContext, step: PipelineStep): Promise<StepOutcome> {
  const { record, state, item } = context;
  const script = step.script as NonNullable<PipelineStep['script']>;
  removeResult(kit.dataDir, record.pipelineId, record.id, step.id);
  kit.history.resultsOf(record).delete(step.id);
  const startedAt = kit.now();
  state.active.set(step.id, { startedAt, waitingFor: null });
  kit.emitRun(record);
  try {
    const call = await callScript(kit, context, {
      ref: script.ref,
      args: fillArgs(script.args, record.inputs),
      stepId: step.id,
      gateId: step.id,
      logFile: join(runDir(kit.dataDir, record.pipelineId, record.id), 'logs', `${step.id}.log`),
    });
    if (call.status === 'stopped') return 'stopped';
    if (call.status === 'rejected' || call.status === 'declined') {
      record.error ??= call.error;
      return 'rejected';
    }
    const missing = step.outputs.filter((path) => !existsSync(join(item.folder, path)));
    const error = call.error ?? (call.status === 'ok' && missing.length > 0 ? `Missing ${missing.length === 1 ? 'output' : 'outputs'}: ${missing.join(', ')}.` : null);
    const endedAt = kit.now();
    const result: StepResult = {
      version: 1,
      stepId: step.id,
      agent: step.agent,
      ok: call.status === 'ok' && error === null,
      summary: call.summary,
      error,
      outputs: step.outputs.filter((path) => !missing.includes(path)),
      usage: { inputTokens: null, outputTokens: null, costUsd: null, durationMs: endedAt - startedAt },
      agentId: record.agentId,
      model: null,
      stepVersion: oneStepVersion('script'),
      startedAt,
      endedAt,
    };
    saveResult(kit.dataDir, record.pipelineId, record.id, result);
    kit.history.resultsOf(record).set(step.id, result);
    return { result };
  } finally {
    state.active.delete(step.id);
    kit.emitRun(record);
  }
}

const RunScriptArgs = z.object({
  script: z.string().min(1).max(500).describe('The script: its name under scripts: in pipeline.yaml, or its path under scripts/ or bin/.'),
  args: z.array(z.string().max(2000)).max(50).optional().describe('Its arguments. No shell sees them.'),
});

/**
 * `run_script` for an orchestrator or subagent session. A gated script waits for its gate on every call, and in
 * Manual or Accept edits for the user's click; the tool answers within the bridge's wait and says to call again.
 */
export function runScriptTool(kit: RunKit, context: ScriptContext, caller: string): BridgeTool {
  const reentry = createReentry<ScriptCallResult>();
  return {
    name: 'run_script',
    description:
      "Runs one of the pipeline's scripts and returns its result. A gated script waits for the user's approval. If it answers that it is still waiting, call it again with the same script and args.",
    inputSchema: inputSchema(RunScriptArgs),
    async run(raw, signal) {
      const parsed = RunScriptArgs.safeParse(raw);
      if (!parsed.success) throw new Error('run_script takes `script` (a name or a path under scripts/ or bin/) and optional `args` (a list of strings).');
      const { script, args = [] } = parsed.data;
      const logFile = join(runDir(kit.dataDir, context.record.pipelineId, context.record.id), 'logs', `${caller}-${randomUUID().slice(0, 8)}.log`);
      const start = () =>
        trackCall(
          context.state,
          callScript(kit, context, { ref: script, args, stepId: caller, gateId: null, logFile }).catch(
            (error: unknown): ScriptCallResult => ({ status: 'failed', summary: null, error: (error as Error).message }),
          ),
        );
      const outcome = await reentry.call(`${script}\u0000${JSON.stringify(args)}`, start, kit.toolWaitMs, signal);
      if (!outcome.done) {
        return { status: 'waiting', message: 'Still waiting for the user or for the script. Call run_script again with the same script and args.' };
      }
      return { ...outcome.value, script };
    },
  };
}
