import { randomUUID } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import type { AgentSession } from '@dashagent/agents';
import {
  parseResultLine,
  readAppFiles,
  stepPrompt,
  stepVersion,
  targetKey,
  withheldFor,
  type EffectiveSafety,
  type Holder,
  type Suite,
  type SuiteStep,
  type RunRecord,
  type StepResult,
} from '@dashagent/suite';
import type { AgentEvent, RouteInfo } from '@dashagent/types';
import { allowBridgeTools, isBridgeTool, type BridgeTool } from '../bridge';
import { scrub } from '../dashboards/secrets';
import type { Work } from '../routing';
import { stepWork } from '../routing/work';
import { promptContextFor } from '../user-context';
import { suiteLaunch } from '../suites/launch';
import { skippedNames } from '../suites/requirements';
import { effectiveFor } from '../suites/safety';
import { readSetup, type SetupFile } from '../suites/setup';
import type { SuiteEntry } from '../suites/store';
import type { StepOutcome } from './coordinator';
import { removeResult, saveResult } from './files';
import { approvesAll, cleared, noteAction, noteAllowed, passGate, type GatePass } from './gates';
import { afterLimit, holdIfLimited } from './hold';
import { dashboardStarted, detectionOf, type Live, type RunKit } from './kit';
import { noteEdits, otherRunsOf } from './others';
import { scheduleProposeTool } from './propose';
import { runScriptStep, runScriptTool, type ScriptContext } from './script-call';
import { watchWrites } from './writes';

/** One step (its gate, its locks, a fresh agent and its result file), and one turn of a fresh agent. */

export interface Turn {
  /** M6b: where the turn ran: the route `routing.session` handed it (the fallback's, after a retry). */
  route: RouteInfo;
  text: string;
  reportedModel: string | null;
  usage: { inputTokens: number | null; outputTokens: number | null; costUsd: number | null };
  turnEnd: Extract<AgentEvent, { type: 'turnEnd' }> | null;
  failure: string | null;
}

const add = (total: number | null, value: number | null) => (value === null ? total : (total ?? 0) + value);

/** Antigravity's own subagent tools (M5b spike): it has no switch, so a turn that starts one is stopped. */
const NATIVE_SUBAGENT_TOOLS = new Set(['invoke_subagent', 'run_workflow', 'swarm', 'define_subagent', 'manage_subagents']);
export const NATIVE_SUBAGENT_FAILURE = 'Antigravity started its own subagent; use message_agent instead.';

/** A gated subagent's agent file changed since its pin (D10): it doesn't run until the user confirms in the app. */
export const AGENT_CHANGED = "This subagent's instructions changed since you reviewed them; confirm the change in the app first.";
export const serverChanged = (name: string) => `The MCP server ${name} changed since you reviewed it; confirm the change in the app first.`;

/**
 * Why a subagent must not run now, or null: its pinned instructions changed, or a reserved MCP server it owns changed
 * (D10). It isn't started without the server either: the user confirms in the app first.
 */
export function ownerRefusal(effective: EffectiveSafety, agent: string): string | null {
  if (effective.changedAgents.has(agent)) return AGENT_CHANGED;
  const server = [...effective.changedServers].find((name) => effective.reservedServers.get(name) === `agent:${agent}`);
  return server ? serverChanged(server) : null;
}

/** A step that was refused before it ran: a failed result, so the run (or the coordinator) hears why. */
function refusedStep(kit: RunKit, record: RunRecord, step: SuiteStep, error: string): StepOutcome {
  const at = kit.now();
  const result: StepResult = {
    version: 1,
    stepId: step.id,
    agent: step.agent,
    ok: false,
    summary: null,
    error,
    outputs: [],
    usage: { inputTokens: null, outputTokens: null, costUsd: null, durationMs: 0 },
    agentId: record.agentId,
    model: null,
    stepVersion: 'refused',
    startedAt: at,
    endedAt: at,
  };
  saveResult(kit.dataDir, record.suiteId, record.id, result);
  kit.history.resultsOf(record).set(step.id, result);
  kit.emitRun(record);
  return { result };
}

/** Why a turn didn't succeed, or null when it ended with `RESULT: ok`. */
export function turnError(turn: Turn): string | null {
  if (turn.failure) return turn.failure;
  if (turn.turnEnd?.status !== 'completed') return turn.turnEnd?.error ?? 'The agent stopped before it finished.';
  const parsed = parseResultLine(turn.text);
  if (!parsed) return "The agent didn't end with a RESULT line.";
  return parsed.ok ? null : parsed.summary || 'The agent reported that it failed.';
}

/**
 * The app's tools in a step's or subagent's session (M5b): `run_script` and, when the suite has collections, the
 * `records_*` tools, which write to this run's log as this step.
 */
export function sessionTools(kit: RunKit, context: ScriptContext, stepId: string): BridgeTool[] {
  const { record, suite } = context;
  const records = suite.collections.length > 0 ? kit.records.tools(record.suiteId, { kind: 'step', runId: record.id, stepId }, { id: record.id, number: record.number }) : [];
  return [runScriptTool(kit, context, stepId), ...records, scheduleProposeTool(kit, record)];
}

export async function runStep(
  kit: RunKit,
  options: {
    record: RunRecord;
    state: Live;
    suite: Suite;
    item: SuiteEntry;
    step: SuiteStep;
    position: { index: number; total: number } | null;
    extra?: string | null;
    /** A subagent's turn in a task or free workflow (M5b): its gate already passed, and its own prompt. */
    turn?: { pass: GatePass; prompt: string };
  },
): Promise<StepOutcome> {
  const { record, state, suite, item, step, position, extra, turn: subagent } = options;
  const { dataDir, history, now } = kit;
  const { registry } = kit.context;
  const { signal } = state.abort;
  if (signal.aborted) return 'stopped';
  if (step.script) return runScriptStep(kit, { record, state, suite, item }, step);

  // The gate follows the agent wherever it runs (D8), from the pinned settings; its id stays the step's (M3).
  let pass: GatePass;
  if (subagent) {
    pass = subagent.pass;
  } else {
    const target = targetKey(suite, { kind: 'agent', name: step.agent });
    const effective = await effectiveFor(dataDir, record.suiteId, suite);
    // The prompt uses this same loaded file, so what would run is exactly what changed since the review.
    const refusal = ownerRefusal(effective, step.agent);
    if (refusal) return refusedStep(kit, record, step, refusal);
    const spec = effective.gate(target);
    pass = await passGate(kit, record, state, step.id, spec);
    if (pass === 'rejected' || pass === 'stopped') return pass;
    noteAction(kit, record, { gateId: step.id, target, spec, pass });
  }

  let release = () => {};
  if (step.locks.length > 0) {
    state.active.set(step.id, { startedAt: null, waitingFor: null });
    try {
      release = await kit.locks.acquire(step.locks, suite.name, signal, (text) => {
        const active = state.active.get(step.id);
        if (active) active.waitingFor = text;
        kit.emitRun(record);
      });
    } catch (error) {
      state.active.delete(step.id);
      if (signal.aborted) return 'stopped';
      throw error;
    }
  }

  try {
    if (signal.aborted) return 'stopped';
    const agentFile = suite.agents.find((agent) => agent.name === step.agent);
    if (!agentFile) throw new Error(`There is no agents/${step.agent}.md.`);
    // M6b: each step picks its agent and model at its own fresh session (checked before it clears its last result).
    const work = runWork(record, item, suite, step, !!subagent);
    const route = await kit.context.routing.pick(work);
    await detectionOf(registry, route.agentId);

    // A rerun starts clean: a killed step leaves no result, so "first missing" stays exact.
    removeResult(dataDir, record.suiteId, record.id, step.id);
    history.resultsOf(record).delete(step.id);
    const startedAt = now();
    state.active.set(step.id, { startedAt, waitingFor: null });
    kit.emitRun(record);

    const done = history.resultsOf(record);
    const at = record.plan.findIndex((planned) => planned.id === step.id);
    const setup = readSetup(dataDir, record.suiteId);
    const context = { record, state, suite, item };
    // Old suites' steps keep exactly the session they had: the app's tools come with M5b's collections and scripts.
    const tools = subagent || suite.collections.length > 0 || suite.scripts.length > 0 ? sessionTools(kit, context, step.id) : undefined;
    const turn = await runSession(kit, {
      record,
      state,
      stepId: step.id,
      work,
      route,
      item,
      suite,
      setup,
      holder: { kind: 'agent', name: step.agent },
      cleared: cleared(record, pass),
      tools,
      noSubagents: record.runner === 'coordinator',
      retry: true,
      prompt:
        subagent?.prompt ??
        stepPrompt({
          suite,
          runner: record.runner,
          step,
          agent: agentFile,
          position,
          inputs: record.inputs,
          fields: suite.workflows.find((workflow) => workflow.id === record.workflow)?.inputs ?? suite.inputs,
          extra,
          setup: setup.values,
          skipped: skippedNames(suite.declares, setup),
          appFiles: readAppFiles(item.folder),
          context: promptContextFor(kit.dataDir, item.folder),
          row: record.record ? { ...record.record, fields: await kit.records.rowOf(record.suiteId, record.record) } : null,
          otherRuns: otherRunsOf(kit, record, suite),
          earlier: record.plan.slice(0, at === -1 ? record.plan.length : at).flatMap((planned) => {
            const result = done.get(planned.id);
            return result ? [{ id: planned.id, ok: result.ok, summary: result.summary, outputs: result.outputs }] : [];
          }),
        }),
      label: `${suite.name} · ${step.id}`,
      kind: 'step',
    });
    if (signal.aborted) return 'stopped';

    const endedAt = now();
    const missing = step.outputs.filter((path) => !existsSync(join(item.folder, path)));
    const error =
      turnError(turn) ?? (missing.length > 0 ? `Missing ${missing.length === 1 ? 'output' : 'outputs'}: ${missing.join(', ')}.` : null);
    const { agentId, model } = turn.route;
    const result: StepResult & { route: RouteInfo } = {
      version: 1,
      stepId: step.id,
      agent: step.agent,
      ok: error === null,
      summary: parseResultLine(turn.text)?.summary || null,
      error,
      outputs: step.outputs.filter((path) => !missing.includes(path)),
      usage: { ...turn.usage, durationMs: endedAt - startedAt },
      agentId,
      // The routed model, so estimates match it; what the agent reported when none is set.
      model: model ?? turn.reportedModel,
      stepVersion: stepVersion({ suite, step, agent: agentFile, agentId, model }),
      startedAt,
      endedAt,
      route: turn.route,
    };
    saveResult(dataDir, record.suiteId, record.id, result);
    history.resultsOf(record).set(step.id, result);
    if (result.ok) history.addSample(record.suiteId, result);
    return { result, text: turn.text };
  } finally {
    release();
    state.active.delete(step.id);
    kit.emitRun(record);
  }
}

/** What a step (or a subagent's turn) of this run asks of routing. Estimates and `models.preview` ask the same. */
export function runWork(record: RunRecord, item: SuiteEntry, suite: Suite, step: SuiteStep, subagent = false): Work {
  return stepWork({ suite, suiteId: record.suiteId, agentId: item.settings.agentId, mode: record.mode, step, workflow: record.workflow ?? null, subagent });
}

interface SessionOptions {
  record: RunRecord;
  state: Live;
  stepId: string;
  /** What routing was asked, and its answer: the session runs on the route `routing.session` hands it. */
  work: Work;
  route: RouteInfo;
  item: SuiteEntry;
  suite: Suite;
  setup: SetupFile;
  prompt: string;
  label: string;
  kind: 'step' | 'coordinator';
  holder: Holder;
  /** The holder's gate is approved in this run (or none holds): it may have its own reservations. */
  cleared: boolean;
  /** The app's tools for this session, through the bridge. Their permission prompts are answered here, never shown. */
  tools?: BridgeTool[];
  /** The agent's own subagent tools off (orchestrator and subagent sessions). */
  noSubagents?: boolean;
  /** M6b: a turn that fails on the agent's usage limit runs once more on the fallback (steps, subagent turns, tasks). */
  retry?: boolean;
}

const newTurn = (route: RouteInfo): Turn => ({ route, text: '', reportedModel: null, usage: { inputTokens: null, outputTokens: null, costUsd: null }, turnEnd: null, failure: null });

/** Why a turn failed, as the agent said it (a usage limit keeps its `[usage_limit]` marker here). */
const failureOf = (turn: Turn) => (turn.turnEnd?.status === 'failed' ? turn.turnEnd.error : turn.failure);

/**
 * One turn of a fresh agent: streams its events (scrubbed of stored key values), turns its requests into the run's,
 * and closes it. The session gets what its holder may have (M5b D8): every reserved key and MCP server is left out
 * except the holder's own once `cleared`, and a dashboard-started run never puts a reserved key in an agent's env.
 */
export async function runSession(kit: RunKit, options: SessionOptions): Promise<Turn> {
  const { record, state } = options;
  // M6: a scheduled run holds before any agent turn while a plan window of its agent is used up (callers see the run stopped).
  if (holdIfLimited(kit, record, state, options.route.agentId)) return { ...newTurn(options.route), failure: record.held?.reason ?? 'The run is held.' };
  const turn = await kit.context.routing.session(options.work, options.route, (route) => runTurn(kit, options, route), options.retry ? failureOf : undefined);
  // M6: the agent's usage limit (after any retry on the fallback) holds a scheduled run (this turn runs again after the
  // reset) and words a run you started's error.
  if (turn.turnEnd?.status === 'failed') turn.turnEnd = { ...turn.turnEnd, error: afterLimit(kit, record, state, turn.turnEnd.error, turn.route.agentId) };
  return turn;
}

/** The turn itself, on the route it was given: everything that depends on the agent reads it from `route`. */
async function runTurn(kit: RunKit, options: SessionOptions, route: RouteInfo): Promise<Turn> {
  const { record, state, stepId, item, suite, setup, prompt, label, kind, holder, tools, noSubagents } = options;
  const { agentId, model } = route;
  const { context } = kit;
  const { signal } = state.abort;
  const turn = newTurn(route);
  const detection = await detectionOf(context.registry, agentId);
  state.routes.set(stepId, route);
  kit.emitRun(record);

  const cwd = realpathSync.native(item.folder);
  const effective = await effectiveFor(kit.dataDir, record.suiteId, suite);
  const reserved = { keys: effective.reservedKeys, servers: effective.reservedServers };
  const withheld = withheldFor(suite, reserved, holder, options.cleared);
  const withhold = { keys: dashboardStarted(record) ? [...reserved.keys.keys()] : withheld.keys, servers: withheld.servers };
  // A session left holding any reserved key or server runs no hook: hooks are files anyone with write access can change.
  const holds = [...reserved.keys.keys()].some((key) => !withhold.keys.includes(key)) || [...reserved.servers.keys()].some((server) => !withhold.servers.includes(server));
  // Key values are read here and go only into the agent's environment and its MCP servers.
  const { launch, problems } = await suiteLaunch({
    folder: cwd,
    declares: suite.declares,
    setup,
    keychain: context.keychain,
    withhold,
    withHooks: !holds,
    sharedServers: context.settings.get().mcpServers,
    ...(kit.connect.authHeader ? { authHeader: kit.connect.authHeader } : {}),
  });
  if (problems.length > 0) {
    turn.failure = `${kind === 'step' ? 'The step' : 'The coordinator'} can't start: ${problems.join(' ')}`;
    return turn;
  }
  const secrets = await kit.secrets.forSuite(record.suiteId);
  const access = tools ? (await context.bridge()).open({ label: `run:${record.id}:${stepId}`, tools }) : null;
  const mcpServers = [...(access ? [access.launch] : []), ...launch.mcpServers];
  const noteWrites = watchWrites(record.suiteId, cwd);
  let session: AgentSession;
  try {
    session = await context.registry.adapter(agentId).start(detection, {
      cwd,
      mode: record.mode,
      model,
      persist: false,
      ...(Object.keys(launch.env).length > 0 ? { env: launch.env } : {}),
      ...(mcpServers.length > 0 ? { mcpServers } : {}),
      ...(launch.hooks ? { hooks: launch.hooks } : {}),
      ...(noSubagents ? { noSubagents: true } : {}),
    });
  } catch (error) {
    access?.close();
    throw error;
  }
  const working = context.activity.start({ kind, agentId, suiteId: record.suiteId, label, modelLabel: route.modelLabel });
  const closeOnStop = () => void session.close().catch(() => {});
  signal.addEventListener('abort', closeOnStop, { once: true });
  let exited!: () => void;
  const exit = new Promise<void>((resolve) => (exited = resolve));
  const dropRequest = (agentRequestId: string) => {
    state.requests = state.requests.filter((entry) => !(entry.session === session && entry.agentRequestId === agentRequestId));
  };
  const ownId = () => `${stepId}:${randomUUID().slice(0, 8)}`;
  const isOwnTool = (toolName: string) => !!tools && isBridgeTool(agentId, toolName, tools);
  const track = (request: Parameters<typeof state.requests.push>[0]['request'], agentRequestId: string) => {
    state.requests.push({ request, session, agentRequestId, answer: (reply) => session.answer(agentRequestId, reply) });
    kit.emitRun(record);
  };

  const off = session.onEvent((event) => {
    if (event.type === 'permission' && isOwnTool(event.toolName)) return;
    noteEdits(state, event, cwd, record.suiteId);
    context.emit({ name: 'runs.event', payload: { runId: record.id, suiteId: record.suiteId, event: { type: 'agent', stepId, event: scrub(event, secrets) } } });
    // Text after a tool call is a new message (Codex sends one per message, with no line break between them),
    // so it starts on a new line and the closing RESULT line stays at the start of one.
    if ((event.type === 'tool' || event.type === 'permission') && turn.text && !turn.text.endsWith('\n')) turn.text += '\n';
    switch (event.type) {
      case 'started':
        turn.reportedModel = event.model;
        break;
      case 'text':
        turn.text += event.delta;
        break;
      case 'tool':
        if (noSubagents && agentId === 'antigravity' && NATIVE_SUBAGENT_TOOLS.has(event.name) && !turn.failure) {
          turn.failure = NATIVE_SUBAGENT_FAILURE;
          void session.interrupt().catch(() => {});
        }
        break;
      case 'usage':
        turn.usage.inputTokens = add(turn.usage.inputTokens, event.inputTokens);
        turn.usage.outputTokens = add(turn.usage.outputTokens, event.outputTokens);
        turn.usage.costUsd = add(turn.usage.costUsd, event.costUsd);
        break;
      case 'permission': {
        const { requestId, toolName, kind: toolKind, title, detail, paths } = event;
        if (approvesAll(record)) {
          // "Approve everything": answered Allow at once, as the bridge tools are, and kept in the run's actions. No card.
          session.answer(requestId, { type: 'permission', decision: 'allow' }).catch(() => {
            // The request was withdrawn (the turn ended or was stopped): nothing to answer.
          });
          noteAllowed(kit, record, { requestId: ownId(), target: `tool:${toolName}`, title, detail }, secrets);
          break;
        }
        track({ type: 'permission', requestId: ownId(), stepId, toolName, kind: toolKind, title, detail, paths }, requestId);
        break;
      }
      // A question always waits for the user, even with "Approve everything": its answer is the user's own words.
      case 'question':
        track({ type: 'question', requestId: ownId(), stepId, questions: event.questions }, event.requestId);
        break;
      case 'requestCancelled':
        dropRequest(event.requestId);
        kit.emitRun(record);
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
  const offTools = tools ? allowBridgeTools(session, tools) : () => {};

  try {
    if (!signal.aborted) await Promise.race([session.prompt(prompt), exit]);
  } catch (error) {
    turn.failure ??= (error as Error).message;
  } finally {
    signal.removeEventListener('abort', closeOnStop);
    await session.close().catch(() => {});
    noteWrites();
    off();
    offTools();
    access?.close();
    working();
    state.requests = state.requests.filter((entry) => entry.session !== session);
  }
  // What is saved, shown or passed on from here keeps no stored key value. (The registry notes its plan readings.)
  turn.text = scrub(turn.text, secrets);
  return turn;
}
