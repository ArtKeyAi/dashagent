import type { AgentEvent, PermissionMode } from '@dashagent/types';
import type { AgentSession, SessionOptions } from '../adapter';
import { createEmitter } from '../emitter';
import { defaultModel, parseModel } from './account';
import { codexEnv, launchArgs, mcpConfig, type Profile } from './launch';
import { NO_SANDBOX_MESSAGE, TRUST, effectiveMode, threadParams, threadProblem, turnOverrides } from './modes';
import { ConfigReadReply, ModelListReply, ReadinessReply, ThreadReply, TurnReply } from './protocol';
import { openServer, type CodexServer } from './server';
import { createTranslator, type Reply } from './translate';

const TURN_STOP_TIMEOUT_MS = 20_000;

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms);
    }),
  ]);
}

interface Turn {
  id: Promise<string>;
  ended: Promise<void>;
  end(): void;
}

/** Whether Codex's own sandbox will enforce `workspace-write`. Only Windows needs the check. */
async function sandboxReady(server: CodexServer, platform: NodeJS.Platform): Promise<boolean> {
  if (platform !== 'win32') return true;
  const reply = ReadinessReply.safeParse(await server.rpc.request('windowsSandbox/readiness', {}).catch(() => null));
  return reply.success && reply.data.status === 'ready';
}

/**
 * Starts `codex app-server`, opens (or resumes) a persisted thread in the requested mode, and checks Codex's reply
 * before any prompt can run. Rejects if the process or the thread can't start.
 */
export async function startCodexSession(
  file: string,
  options: SessionOptions,
  profile: Profile,
  platform: NodeJS.Platform = process.platform,
): Promise<AgentSession> {
  const emitter = createEmitter<AgentEvent>();
  // Events wait here until the caller has subscribed, so nothing is emitted before `start` resolves.
  let queue: AgentEvent[] | null = [];
  const emit = (event: AgentEvent) => (queue ? queue.push(event) : emitter.emit(event));
  let mode: PermissionMode = options.mode;
  let turn: Turn | null = null;
  let closing: Promise<void> | null = null;
  let exited = false;

  const translator = createTranslator({ cwd: options.cwd, platform, mode: () => mode, apiKey: !!profile.apiKey });

  function endTurn(): void {
    const current = turn;
    turn = null;
    current?.end();
  }

  function reply(id: number | string, answer: Reply): void {
    if ('result' in answer) server.rpc.respond(id, answer.result);
    else server.rpc.respondError(id, answer.error.code, answer.error.message);
  }

  const server = await openServer(
    file,
    { cwd: options.cwd, env: codexEnv(file, profile, options.env), args: launchArgs(profile, platform) },
    {
      onNotification(method, params) {
        const step = translator.notification(method, params);
        for (const event of step.events) emit(event);
        if (step.turnEnded) endTurn();
      },
      onRequest(id, method, params) {
        const step = translator.request(id, method, params);
        if (step.reply) reply(id, step.reply);
        for (const event of step.events) emit(event);
      },
      onMalformed(_line, reason) {
        emit({ type: 'error', message: `Codex sent a message the app couldn't read (${reason}).` });
      },
    },
  );

  let threadId: string;
  let model: string;
  let effort: string;
  let ready: boolean;
  let problem: string | null;
  // Mode changes (and resumed threads, which keep their stored policy) are applied per turn.
  let overrides = !!options.resumeId;
  try {
    ready = await sandboxReady(server, platform);
    const config = ConfigReadReply.parse(await server.rpc.request('config/read', { cwd: options.cwd, includeLayers: true }));
    const chosen =
      options.model ?? defaultModel(ModelListReply.parse(await server.rpc.request('model/list', { includeHidden: false, limit: 100 })).data);
    if (!chosen) throw new Error('Codex listed no models to run.');
    ({ model, effort } = parseModel(chosen));

    mode = effectiveMode(options.mode, ready);
    if (mode !== options.mode) emit({ type: 'error', message: NO_SANDBOX_MESSAGE });

    const servers = mcpConfig(config, TRUST[mode] === 'trusted', options.mcpServers);
    const params = threadParams({
      cwd: options.cwd,
      mode,
      model,
      effort,
      platform,
      config: Object.keys(servers).length ? { mcp_servers: servers } : {},
    });
    const raw = options.resumeId
      ? await server.rpc.request('thread/resume', { ...params, threadId: options.resumeId, excludeTurns: true })
      : await server.rpc.request('thread/start', { ...params, ephemeral: options.persist === false });
    const thread = ThreadReply.parse(raw);
    threadId = thread.thread.id;
    translator.setThread(threadId);
    problem = threadProblem(thread, mode, ready, { checkPolicy: !options.resumeId });
  } catch (error) {
    await server.close();
    throw error;
  }

  if (problem) emit({ type: 'error', message: problem });
  emit({ type: 'started', sessionId: threadId, model: `${model}@${effort}` });

  void server.exited.then((code) => {
    exited = true;
    for (const event of translator.exited(!!turn, server.stderrTail() || `Codex stopped (exit code ${code}).`)) emit(event);
    endTurn();
    emit({ type: 'exit', code });
  });

  async function interrupt(): Promise<void> {
    const current = turn;
    if (!current || exited) return;
    const turnId = await current.id;
    await server.rpc.request('turn/interrupt', { threadId, turnId });
    await withTimeout(current.ended, TURN_STOP_TIMEOUT_MS, 'Codex didn\'t stop the turn in time.');
  }

  return {
    agentId: 'codex',
    get sessionId() {
      return threadId;
    },

    onEvent(listener) {
      const off = emitter.on(listener);
      if (queue) {
        const waiting = queue;
        queue = null;
        for (const event of waiting) emitter.emit(event);
      }
      return off;
    },

    prompt(text) {
      if (exited || closing) return Promise.reject(new Error('Codex has exited.'));
      if (turn) return Promise.reject(new Error('Codex is still working on the last message.'));
      // Never run a turn in a mode Codex didn't confirm.
      if (problem) {
        emit({ type: 'turnEnd', status: 'failed', error: problem });
        return Promise.resolve();
      }
      translator.startTurn();
      let end!: () => void;
      const ended = new Promise<void>((resolve) => (end = resolve));
      const started = server.rpc.request('turn/start', {
        threadId,
        input: [{ type: 'text', text, text_elements: [] }],
        model,
        effort,
        ...(overrides ? turnOverrides(mode) : {}),
      });
      const id = started.then((raw) => TurnReply.parse(raw).turn.id);
      turn = { id, ended, end };
      id.catch((error: unknown) => {
        if (turn?.ended !== ended) return;
        emit({ type: 'turnEnd', status: 'failed', error: (error as Error).message });
        endTurn();
      });
      return ended;
    },

    async answer(requestId, answer) {
      const { id, result } = translator.answer(requestId, answer);
      server.rpc.respond(id, result);
    },

    async setMode(next) {
      if (effectiveMode(next, ready) !== next) throw new Error(NO_SANDBOX_MESSAGE);
      if (next === mode) return;
      mode = next;
      overrides = true;
    },

    interrupt,

    close() {
      closing ??= (async () => {
        await interrupt().catch(() => {});
        await server.close();
      })();
      return closing;
    },
  };
}
