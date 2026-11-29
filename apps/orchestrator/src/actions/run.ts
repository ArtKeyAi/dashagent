import { randomUUID } from 'node:crypto';
import { writeFileSync, mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { loadSuite, ONE_STEP_ID, renderArgs, renderValue, withheldFor, type RunRecord, type StepResult, type Suite, type SuiteAction } from '@dashagent/suite';
import type { RecordFields } from '@dashagent/types';
import { scrub, type Secrets } from '../dashboards/secrets';
import { callUpstreamTool } from '../mcp-proxy';
import type { SuiteEntry } from '../suites/store';
import { effectiveFor } from '../suites/safety';
import { readSetup } from '../suites/setup';
import { oneStepVersion, removeResult, runDir, saveResult } from '../runs/files';
import { approvesAll, askCard, cleared, nextCallGateId, noteAction, noteAllowed, passGate } from '../runs/gates';
import { declaredKeyValues } from '../runs/keys';
import type { Live, RunKit } from '../runs/kit';
import type { RunOutcome } from '../runs/loop';
import { otherRunsOf } from '../runs/others';
import { watchWrites } from '../runs/writes';
import { ACTION_CHANGED, actionTarget, recordsInput, startedByAgent, toolOutput } from './index';
import { actionFile, executeScript } from './script';

/**
 * The run of a tracked action (kind `action`, M6d): in order, its pinned hash, its gate (`action:<name>#<k>`), Manual's
 * card when an agent started it (an approved gate already counts as the click), a fresh look at the files, only its own
 * reserved keys once cleared, the script or the MCP tool, and its record changes in the run's own log, so undo takes
 * them away with its files. `loop.ts` makes the checkpoints before and after.
 */

type Call =
  | { status: 'ok'; summary: string | null; error: null }
  | { status: 'failed'; summary: string | null; error: string | null }
  | { status: 'rejected'; error: string }
  | { status: 'stopped'; error: string }
  | { status: 'refused'; error: string };

const STEP = ONE_STEP_ID.action;

/** The action's gate in this run: the one it already has (after a restart), else the next. */
function gateIdOf(record: RunRecord, name: string): string {
  const target = actionTarget(name);
  return record.gates.find((gate) => gate.stepId.startsWith(`${target}#`))?.stepId ?? nextCallGateId(record, target);
}

async function callTracked(kit: RunKit, record: RunRecord, state: Live, item: SuiteEntry, first: Suite, name: string): Promise<Call> {
  const { signal } = state.abort;
  const stopped: Call = { status: 'stopped', error: 'The run was stopped.' };
  const refused = (error: string): Call => ({ status: 'refused', error });
  const target = actionTarget(name);
  const found = (suite: Suite) => suite.actions.find((action) => action.name === name) ?? null;
  if (!found(first)) return refused(`The action "${name}" isn't in the suite any more.`);
  let effective = await effectiveFor(kit.dataDir, record.suiteId, first);
  if (effective.changedActions.has(name)) return refused(ACTION_CHANGED);
  const spec = effective.gate(target);

  const gateId = gateIdOf(record, name);
  const pass = await passGate(kit, record, state, gateId, spec);
  if (pass === 'stopped') return stopped;
  if (pass === 'rejected') {
    const gate = record.gates.find((entry) => entry.stepId === gateId);
    return { status: 'rejected', error: `Rejected at "${spec?.label ?? name}"${gate?.comment ? `: ${gate.comment.replace(/[.!?]+$/, '')}` : ''}.` };
  }

  // The files may have changed during the wait: read them again right before it runs.
  const fresh = await loadSuite(item.folder);
  if (!fresh.ok) return refused(`The suite doesn't load: ${fresh.problems.map((problem) => `${problem.file}: ${problem.message}`).join(' ')}`);
  const suite = fresh.suite;
  const action = found(suite);
  if (!action) return refused(`The action "${name}" isn't in the suite any more.`);
  effective = await effectiveFor(kit.dataDir, record.suiteId, suite);
  if (effective.changedActions.has(name)) return refused(ACTION_CHANGED);

  const secrets = await kit.secrets.forSuite(record.suiteId);
  const row = record.record ? await kit.records.rowOf(record.suiteId, record.record) : null;
  const fields = record.record && row ? { id: record.record.id, ...row } : null;
  // Manual's card (and Accept edits', as for any command): only for an agent's call. Your own click never asks.
  if (startedByAgent(record.id) && pass !== 'approved' && record.mode !== 'auto') {
    const what = action.mcp ? `${action.mcp.tool} · ${action.mcp.server}` : [action.run, ...renderArgs(action.args, record.inputs, fields)].join(' ');
    const card = { title: scrub(`Run ${action.title}`, secrets).slice(0, 300), detail: scrub(what, secrets).slice(0, 300) };
    if (approvesAll(record)) {
      noteAllowed(kit, record, { requestId: `${STEP}:${randomUUID().slice(0, 8)}`, target, ...card }, secrets);
    } else {
      const answer = await askCard(kit, record, state, { type: 'permission', stepId: STEP, toolName: 'action', kind: 'execute', ...card, paths: action.run ? [action.run] : [] });
      if (answer === 'stopped') return stopped;
      if (answer.type !== 'permission' || answer.decision !== 'allow') return { status: 'rejected', error: `You declined to run ${action.title}.` };
    }
  }
  noteAction(kit, record, { gateId, target, spec, pass });

  if (action.mcp) {
    try {
      const result = await callUpstreamTool(kit.context, record.suiteId, action.mcp.server, action.mcp.tool, renderValue(action.mcp.args, record.inputs, fields) as Record<string, unknown>, record.id);
      const { output, error } = toolOutput(scrub(result, secrets));
      saveOutput(kit, record, output);
      return error ? { status: 'failed', summary: null, error } : { status: 'ok', summary: null, error: null };
    } catch (error) {
      return { status: 'failed', summary: null, error: scrub((error as Error).message, secrets) };
    }
  }
  // Only its own reserved keys, and only once its gate is cleared; never another holder's.
  const withheld = withheldFor({ keys: effective.reservedKeys, servers: effective.reservedServers }, { kind: 'action', name }, cleared(record, pass)).keys;
  return runTrackedScript(kit, record, state, suite, item, action, { withheld, fields, secrets });
}

async function runTrackedScript(
  kit: RunKit,
  record: RunRecord,
  state: Live,
  suite: Suite,
  item: SuiteEntry,
  action: SuiteAction,
  options: { withheld: string[]; fields: RecordFields | null; secrets: Secrets },
): Promise<Call> {
  const { secrets } = options;
  const keys = await declaredKeyValues(suite.declares, readSetup(kit.dataDir, record.suiteId), kit.context.keychain, options.withheld);
  if (keys.problems.length > 0) return { status: 'failed', summary: null, error: `The action can't start: ${keys.problems.join(' ')}` };

  const folder = realpathSync.native(item.folder);
  let file: string;
  try {
    file = actionFile(folder, action.run as string);
  } catch (error) {
    return { status: 'refused', error: (error as Error).message };
  }
  const dir = join(runDir(kit.dataDir, record.suiteId, record.id), 'action');
  mkdirSync(dir, { recursive: true });
  // The suite's other active runs, as the agents' notes have them, beside the records files.
  const othersFile = join(dir, 'other-runs.json');
  writeFileSync(othersFile, `${JSON.stringify(otherRunsOf(kit, record, suite), null, 2)}\n`, 'utf8');
  const noteWrites = watchWrites(record.suiteId, folder);
  let result;
  try {
    result = await executeScript({
      folder,
      file,
      args: renderArgs(action.args, record.inputs, options.fields),
      env: { ...keys.values, DASHAGENT_OTHER_RUNS: othersFile },
      hasBin: suite.declares.hasBin,
      records: recordsInput(folder, suite),
      dir,
      logFile: join(runDir(kit.dataDir, record.suiteId, record.id), 'logs', `${STEP}.log`),
      timeoutSeconds: action.timeoutSeconds,
      signal: state.abort.signal,
      secrets,
      // Output streams like an agent's text, so the run's card and the dashboard's stages show it live.
      onOutput: (delta) =>
        kit.context.emit({ name: 'runs.event', payload: { runId: record.id, suiteId: record.suiteId, event: { type: 'agent', stepId: STEP, event: { type: 'text', delta } } } }),
    });
  } finally {
    noteWrites();
  }
  if (result.status === 'stopped') return { status: 'stopped', error: 'The run was stopped.' };
  saveOutput(kit, record, result.output);
  if (result.status === 'failed') return { status: 'failed', summary: result.summary, error: result.error };
  // Its record changes go to the run's own log, so undo takes them away.
  const skipped = [
    ...result.problems,
    ...(await kit.records.applyChanges(record.suiteId, result.changes, { kind: 'script', runId: record.id, stepId: STEP }, { id: record.id, number: record.number })),
  ];
  if (skipped.length === 0) return { status: 'ok', summary: result.summary, error: null };
  const note = `${skipped.length} record ${skipped.length === 1 ? 'change' : 'changes'} skipped: ${skipped.join('; ')}`;
  return { status: 'ok', summary: result.summary ? `${result.summary} (${note})` : note, error: null };
}

/** A tracked action's JSON output, kept beside its run. */
function saveOutput(kit: RunKit, record: RunRecord, output: unknown): void {
  if (output === null || output === undefined) return;
  const dir = join(runDir(kit.dataDir, record.suiteId, record.id), 'action');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'output.json'), `${JSON.stringify(output, null, 2)}\n`, 'utf8');
}

/** The run of a tracked action (kind `action`): its one step's result is saved like an agent step's. */
export async function driveAction(kit: RunKit, record: RunRecord, state: Live, suite: Suite, item: SuiteEntry): Promise<RunOutcome> {
  const name = record.action?.name;
  if (!name) return { ok: false, error: 'This run names no action.' };
  removeResult(kit.dataDir, record.suiteId, record.id, STEP);
  kit.history.resultsOf(record).delete(STEP);
  const startedAt = kit.now();
  state.active.set(STEP, { startedAt, waitingFor: null });
  kit.emitRun(record);
  try {
    const call = await callTracked(kit, record, state, item, suite, name);
    if (call.status === 'stopped') return 'stopped';
    if (call.status === 'rejected') {
      record.error ??= call.error;
      return 'rejected';
    }
    if (call.status === 'refused') return { ok: false, error: call.error };
    const endedAt = kit.now();
    const result: StepResult = {
      version: 1,
      stepId: STEP,
      agent: STEP,
      ok: call.status === 'ok',
      summary: call.summary,
      error: call.error,
      outputs: [],
      usage: { inputTokens: null, outputTokens: null, costUsd: null, durationMs: endedAt - startedAt },
      agentId: record.agentId,
      model: null,
      stepVersion: oneStepVersion('action'),
      startedAt,
      endedAt,
    };
    saveResult(kit.dataDir, record.suiteId, record.id, result);
    kit.history.resultsOf(record).set(STEP, result);
    return { ok: result.ok, error: result.error };
  } finally {
    state.active.delete(STEP);
    kit.emitRun(record);
  }
}
