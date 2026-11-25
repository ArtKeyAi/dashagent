import { randomUUID } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import type { AgentSession, Detection, McpLaunch } from '@dashagent/agents';
import { gateCheck, parseResultLine, stepPrompt, stepVersion, type Pipeline, type PipelineStep, type RunRecord, type StepResult } from '@dashagent/pipeline';
import type { AgentEvent, AgentId, PipelineDeclares } from '@dashagent/types';
import { pipelineLaunch } from '../pipelines/launch';
import { readSetup, type SetupFile } from '../pipelines/setup';
import type { PipelineEntry } from '../pipelines/store';
import type { StepOutcome } from './coordinator';
import { removeResult, saveResult } from './files';
import { waitForGate } from './gates';
import { detectionOf, tierModel, type Live, type RunKit } from './kit';

/** One step (its gate, its locks, a fresh agent and its result file), and one turn of a fresh agent. */

export interface Turn {
  text: string;
  reportedModel: string | null;
  usage: { inputTokens: number | null; outputTokens: number | null; costUsd: number | null };
  turnEnd: Extract<AgentEvent, { type: 'turnEnd' }> | null;
  failure: string | null;
}

const add = (total: number | null, value: number | null) => (value === null ? total : (total ?? 0) + value);

/** Why a turn didn't succeed, or null when it ended with `RESULT: ok`. */
export function turnError(turn: Turn): string | null {
  if (turn.failure) return turn.failure;
  if (turn.turnEnd?.status !== 'completed') return turn.turnEnd?.error ?? 'The agent stopped before it finished.';
  const parsed = parseResultLine(turn.text);
  if (!parsed) return "The agent didn't end with a RESULT line.";
  return parsed.ok ? null : parsed.summary || 'The agent reported that it failed.';
}

export async function runStep(
  kit: RunKit,
  options: {
    record: RunRecord;
    state: Live;
    pipeline: Pipeline;
    item: PipelineEntry;
    step: PipelineStep;
    position: { index: number; total: number } | null;
    extra?: string | null;
  },
): Promise<StepOutcome> {
  const { record, state, pipeline, item, step, position, extra } = options;
  const { dataDir, history, now } = kit;
  const { registry } = kit.context;
  const { signal } = state.abort;
  if (signal.aborted) return 'stopped';

  const gate = gateCheck(step.id, step.gate, record.alwaysAsk, record.gates);
  if (gate === 'rejected') return 'rejected';
  if (gate === 'pending' && step.gate) {
    if (!record.gates.some((candidate) => candidate.stepId === step.id)) {
      record.gates.push({ stepId: step.id, spec: step.gate, state: 'pending', comment: null, decidedAt: null });
    }
    const decision = await waitForGate(kit, record, state, step.id);
    if (decision !== 'approved') return decision;
  }

  let release = () => {};
  if (step.locks.length > 0) {
    state.step = { stepId: step.id, startedAt: null, waitingFor: null };
    try {
      release = await kit.locks.acquire(step.locks, pipeline.name, signal, (text) => {
        if (state.step) state.step.waitingFor = text;
        kit.emitRun(record);
      });
    } catch (error) {
      if (signal.aborted) return 'stopped';
      throw error;
    }
  }

  try {
    if (signal.aborted) return 'stopped';
    const agentFile = pipeline.agents.find((agent) => agent.name === step.agent);
    if (!agentFile) throw new Error(`There is no agents/${step.agent}.md.`);
    const { agentId } = record;
    const detection = await detectionOf(registry, agentId);
    const model = tierModel(registry, agentId, step.tier);

    // A rerun starts clean: a killed step leaves no result, so "first missing" stays exact.
    removeResult(dataDir, record.pipelineId, record.id, step.id);
    history.resultsOf(record).delete(step.id);
    const startedAt = now();
    state.step = { stepId: step.id, startedAt, waitingFor: null };
    kit.emitRun(record);

    const done = history.resultsOf(record);
    const at = record.plan.findIndex((planned) => planned.id === step.id);
    const setup = readSetup(dataDir, record.pipelineId);
    const turn = await runSession(kit, {
      record,
      state,
      stepId: step.id,
      agentId,
      detection,
      folder: item.folder,
      declares: pipeline.declares,
      setup,
      model,
      prompt: stepPrompt({
        pipeline,
        runner: record.runner,
        step,
        agent: agentFile,
        position,
        inputs: record.inputs,
        fields: pipeline.inputs,
        extra,
        setup: setup.values,
        earlier: record.plan.slice(0, at === -1 ? record.plan.length : at).flatMap((planned) => {
          const result = done.get(planned.id);
          return result ? [{ id: planned.id, ok: result.ok, summary: result.summary, outputs: result.outputs }] : [];
        }),
      }),
      label: `${pipeline.name} · ${step.id}`,
      kind: 'step',
    });
    if (signal.aborted) return 'stopped';

    const endedAt = now();
    const missing = step.outputs.filter((path) => !existsSync(join(item.folder, path)));
    const error =
      turnError(turn) ?? (missing.length > 0 ? `Missing ${missing.length === 1 ? 'output' : 'outputs'}: ${missing.join(', ')}.` : null);
    const result: StepResult = {
      version: 1,
      stepId: step.id,
      agent: step.agent,
      ok: error === null,
      summary: parseResultLine(turn.text)?.summary || null,
      error,
      outputs: step.outputs.filter((path) => !missing.includes(path)),
      usage: { ...turn.usage, durationMs: endedAt - startedAt },
      agentId,
      // The tier's model, so estimates match it; what the agent reported when no tier is set.
      model: model ?? turn.reportedModel,
      stepVersion: stepVersion({ pipeline, step, agent: agentFile, agentId, model }),
      startedAt,
      endedAt,
    };
    saveResult(dataDir, record.pipelineId, record.id, result);
    history.resultsOf(record).set(step.id, result);
    if (result.ok) history.addSample(record.pipelineId, result);
    return { result };
  } finally {
    release();
    state.step = null;
    kit.emitRun(record);
  }
}

/** One turn of a fresh agent: streams its events, turns its requests into the run's, and closes it. */
export async function runSession(
  kit: RunKit,
  options: {
    record: RunRecord;
    state: Live;
    stepId: string;
    agentId: AgentId;
    detection: Detection;
    folder: string;
    /** What the pipeline passes to every session: keys, MCP servers, `bin/`. */
    declares: PipelineDeclares;
    setup: SetupFile;
    model: string | null;
    prompt: string;
    label: string;
    kind: 'step' | 'coordinator';
    /** The session's own servers (the coordinator's bridge), before the pipeline's. */
    mcpServers?: McpLaunch[];
    /** The bridge's own tools: their permission prompts are answered elsewhere, never shown. */
    isOwnTool?: (toolName: string) => boolean;
    onSession?: (session: AgentSession) => () => void;
  },
): Promise<Turn> {
  const { record, state, stepId, agentId, detection, folder, declares, setup, model, prompt, label, kind, isOwnTool, onSession } = options;
  const { context } = kit;
  const { signal } = state.abort;
  const turn: Turn = { text: '', reportedModel: null, usage: { inputTokens: null, outputTokens: null, costUsd: null }, turnEnd: null, failure: null };

  const cwd = realpathSync.native(folder);
  // Key values are read here and go only into the agent's environment.
  const { launch, problems } = await pipelineLaunch({ folder: cwd, declares, setup, keychain: context.keychain });
  if (problems.length > 0) {
    turn.failure = `${kind === 'step' ? 'The step' : 'The coordinator'} can't start: ${problems.join(' ')}`;
    return turn;
  }
  const mcpServers = [...(options.mcpServers ?? []), ...launch.mcpServers];
  // Hooks seam: `launch.hooks` goes to the adapter once the runtime spike (M4 task 3) settles how each agent runs them.
  const session = await context.registry.adapter(agentId).start(detection, {
    cwd,
    mode: record.mode,
    model,
    persist: false,
    ...(Object.keys(launch.env).length > 0 ? { env: launch.env } : {}),
    ...(mcpServers.length > 0 ? { mcpServers } : {}),
  });
  const working = context.activity.start({ kind, agentId, pipelineId: record.pipelineId, label });
  const closeOnStop = () => void session.close().catch(() => {});
  signal.addEventListener('abort', closeOnStop, { once: true });
  let exited!: () => void;
  const exit = new Promise<void>((resolve) => (exited = resolve));
  const dropRequest = (agentRequestId: string) => {
    state.requests = state.requests.filter((entry) => !(entry.session === session && entry.agentRequestId === agentRequestId));
  };
  const ownId = () => `${stepId}:${randomUUID().slice(0, 8)}`;

  const off = session.onEvent((event) => {
    if (event.type === 'permission' && isOwnTool?.(event.toolName)) return;
    context.emit({ name: 'runs.event', payload: { runId: record.id, pipelineId: record.pipelineId, event: { type: 'agent', stepId, event } } });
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
      case 'usage':
        turn.usage.inputTokens = add(turn.usage.inputTokens, event.inputTokens);
        turn.usage.outputTokens = add(turn.usage.outputTokens, event.outputTokens);
        turn.usage.costUsd = add(turn.usage.costUsd, event.costUsd);
        break;
      case 'permission': {
        const { requestId, toolName, kind: toolKind, title, detail, paths } = event;
        state.requests.push({
          request: { type: 'permission', requestId: ownId(), stepId, toolName, kind: toolKind, title, detail, paths },
          session,
          agentRequestId: requestId,
        });
        kit.emitRun(record);
        break;
      }
      case 'question':
        state.requests.push({
          request: { type: 'question', requestId: ownId(), stepId, questions: event.questions },
          session,
          agentRequestId: event.requestId,
        });
        kit.emitRun(record);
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
  const offExtra = onSession?.(session) ?? (() => {});

  try {
    if (!signal.aborted) await Promise.race([session.prompt(prompt), exit]);
  } catch (error) {
    turn.failure = (error as Error).message;
  } finally {
    signal.removeEventListener('abort', closeOnStop);
    await session.close().catch(() => {});
    off();
    offExtra();
    working();
    state.requests = state.requests.filter((entry) => entry.session !== session);
  }
  return turn;
}
