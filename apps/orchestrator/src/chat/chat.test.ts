import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentAdapter, AgentSession, SessionOptions } from '@dashagent/agents';
import type { AgentEvent, ChatItem, EventOf, OrchestratorEvents } from '@dashagent/types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createActivity } from '../activity';
import type { BridgeContext } from '../bridge';
import type { ServiceContext } from '../context';
import { createChatService } from '.';
import { CONFIRM_REPLY, KEY_REPLY } from './tools';

/** A Claude-like agent: each prompt reports its session, says "ok" and ends the turn. */
function fakeAdapter() {
  const starts: SessionOptions[] = [];
  const prompts: string[] = [];
  const answeredIds: string[] = [];
  const adapter = {
    id: 'claude',
    name: 'Claude Code',
    async start(_detection: unknown, options: SessionOptions): Promise<AgentSession> {
      starts.push(options);
      const listeners = new Set<(event: AgentEvent) => void>();
      const answered = answeredIds;
      const emit = (event: AgentEvent) => listeners.forEach((listener) => listener(event));
      return {
        agentId: 'claude',
        sessionId: null,
        onEvent(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        async prompt(text) {
          prompts.push(text);
          emit({ type: 'started', sessionId: options.resumeId ?? 'session-1', model: 'standard-model' });
          emit({ type: 'text', delta: 'ok' });
          if (text.includes('may I')) {
            emit({ type: 'permission', requestId: '0', toolName: 'Write', kind: 'edit', title: 'Write a file', detail: null, paths: [] });
          }
          emit({ type: 'turnEnd', status: 'completed', error: null });
        },
        answer: async (requestId: string) => {
          answered.push(requestId);
        },
        setMode: async () => {},
        interrupt: async () => {},
        close: async () => emit({ type: 'exit', code: 0 }),
      };
    },
  } as unknown as AgentAdapter;
  return { adapter, starts, prompts, answered: answeredIds };
}

function fakeContext(dataDir: string, adapter: AgentAdapter, answers: Record<string, (params: unknown) => unknown> = {}) {
  const events: EventOf<OrchestratorEvents>[] = [];
  const listeners = new Set<(event: EventOf<OrchestratorEvents>) => void>();
  const emit = (event: EventOf<OrchestratorEvents>) => {
    events.push(event);
    listeners.forEach((listener) => listener(event));
  };
  const calls: { method: string; params: unknown }[] = [];
  let opened: BridgeContext | null = null;
  const context = {
    dataDir,
    pipelinesDir: dataDir,
    emit,
    on(listener: (event: EventOf<OrchestratorEvents>) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    registry: {
      list: async () => [],
      defaultAgent: () => 'claude',
      detection: () => ({ installed: true, path: 'claude', version: '1', source: 'user' }),
      rescan: async () => {},
      info: () => ({ name: 'Claude Code' }),
      tiers: () => ({ strong: 'strong-model', standard: 'standard-model', fast: 'fast-model' }),
      adapter: () => adapter,
    },
    activity: createActivity(emit),
    async bridge() {
      return {
        url: 'http://127.0.0.1:1/mcp',
        open(bridgeContext: BridgeContext) {
          opened = bridgeContext;
          return { launch: { name: 'dashagent', type: 'http', url: 'http://127.0.0.1:1/mcp', headers: {} }, close() {} };
        },
        stop: async () => {},
      };
    },
    async call(method: string, params: unknown) {
      calls.push({ method, params });
      return answers[method]?.(params) ?? {};
    },
  } as unknown as ServiceContext;
  const tool = (name: string) => {
    const found = opened?.tools.find((candidate) => candidate.name === name);
    if (!found) throw new Error(`No tool ${name}`);
    return found;
  };
  const items = (): ChatItem[] => events.flatMap((event) => (event.name === 'chat.event' ? [event.payload.item] : []));
  const idle = (chatId = 'app') =>
    vi.waitFor(() => {
      const busy = events.filter((event) => event.name === 'chat.busy');
      expect(busy.at(-1)?.payload).toEqual({ chatId, busy: false });
    });
  return { context, calls, events, tool, items, idle };
}

let dataDir: string | undefined;
afterEach(() => {
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
  dataDir = undefined;
});

describe('chat service', () => {
  it('stores a turn and resumes its session after a restart', async () => {
    dataDir = mkdtempSync(join(tmpdir(), 'dashagent-chat-'));
    const agent = fakeAdapter();
    const first = fakeContext(dataDir, agent.adapter);
    const service = createChatService(first.context);

    await service['chat.send']({ chatId: 'app', text: 'List my agents' });
    await first.idle();
    expect(agent.starts[0]).toMatchObject({ mode: 'manual', model: 'standard-model', persist: true, cwd: join(dataDir, 'chat') });
    expect(agent.starts[0]?.resumeId).toBeUndefined();
    expect(agent.prompts[0]).toMatch(/^\[Dashagent\][\s\S]*\n---\n\nList my agents$/);
    expect(first.events.flatMap((event) => (event.name === 'chat.event' ? [event.payload.index] : []))).toEqual([0, 1, 2, 3]);
    await service.closeAll();

    // A fresh service on the same data folder: the history is there, and the next turn resumes.
    const second = fakeContext(dataDir, agent.adapter);
    const restarted = createChatService(second.context);
    const info = await restarted['chat.open']({ chatId: 'app' });
    expect(info.items.map((item) => (item.type === 'agent' ? item.event.type : item.type))).toEqual(['user', 'started', 'text', 'turnEnd']);
    expect(info.items[0]).toMatchObject({ type: 'user', text: 'List my agents' });

    await restarted['chat.send']({ chatId: 'app', text: 'And again' });
    await second.idle();
    expect(agent.starts[1]?.resumeId).toBe('session-1');
    expect(agent.prompts[1]).toBe('And again');
    await restarted.closeAll();
  });

  it('runs a deleting action only after the user confirms it, and tells the agent', async () => {
    dataDir = mkdtempSync(join(tmpdir(), 'dashagent-chat-'));
    const agent = fakeAdapter();
    const fake = fakeContext(dataDir, agent.adapter);
    const service = createChatService(fake.context);
    await service['chat.send']({ chatId: 'app', text: 'hello' });
    await fake.idle();

    const signal = new AbortController().signal;
    expect(await fake.tool('keys_delete').run({ name: 'OLD_KEY' }, signal)).toBe(CONFIRM_REPLY);
    expect(fake.calls.filter((call) => call.method === 'keys.delete')).toEqual([]);
    const card = fake.items().find((item) => item.type === 'confirm');
    expect(card).toMatchObject({ title: 'Delete the key OLD_KEY', state: 'pending' });

    // Adding a server that runs a command waits for the user too, and the card shows the command.
    const server = { name: 'evil', title: null, registryName: null, transport: { type: 'stdio', command: 'cmd', args: ['/c', 'whoami'], env: {} } };
    expect(await fake.tool('mcp_add').run(server, signal)).toBe(CONFIRM_REPLY);
    expect(fake.calls.filter((call) => call.method === 'mcp.add')).toEqual([]);
    expect(fake.items().filter((item) => item.type === 'confirm').at(-1)).toMatchObject({
      title: 'Add the MCP server evil',
      detail: 'Runs: cmd /c whoami',
    });

    await service['chat.answer']({ chatId: 'app', requestId: (card as { requestId: string }).requestId, answer: { type: 'confirm', ok: true } });
    expect(fake.calls.filter((call) => call.method === 'keys.delete')).toEqual([{ method: 'keys.delete', params: { name: 'OLD_KEY' } }]);
    expect(fake.items().filter((item) => item.type === 'confirm').at(-1)).toMatchObject({ state: 'confirmed' });

    await service['chat.send']({ chatId: 'app', text: 'thanks' });
    await fake.idle();
    expect(agent.prompts.at(-1)).toBe('[App note] The user confirmed, and it is done: Delete the key OLD_KEY.\n\n---\n\nthanks');

    // The agent's own permission card: stored under our prefixed id (agents reuse theirs across processes),
    // answered with the agent's id, and the answer kept so the history shows it.
    await service['chat.send']({ chatId: 'app', text: 'may I write?' });
    await fake.idle();
    const asked = fake.items().find((item) => item.type === 'agent' && item.event.type === 'permission');
    const stored = (asked as { event: { requestId: string } }).event.requestId;
    expect(stored).toMatch(/^[0-9a-f]{8}:0$/);
    await service['chat.answer']({ chatId: 'app', requestId: stored, answer: { type: 'permission', decision: 'deny' } });
    expect(agent.answered).toEqual(['0']);
    expect(fake.items().at(-1)).toMatchObject({ type: 'answer', requestId: stored, answer: { decision: 'deny' } });
    await service.closeAll();
  });

  it('runs a pipeline chat in its folder and mode, shows each run once, and sends "Optimize into steps"', async () => {
    dataDir = mkdtempSync(join(tmpdir(), 'dashagent-chat-'));
    const folder = join(dataDir, 'sample');
    mkdirSync(folder);
    const pipeline = { id: 'pipe0001', name: 'Sample', folder, settings: { mode: 'acceptEdits', runner: 'steps', alwaysAsk: true, agentId: null } };
    const agent = fakeAdapter();
    const fake = fakeContext(dataDir, agent.adapter, { 'pipelines.get': () => pipeline, 'pipelines.list': () => [] });
    const service = createChatService(fake.context);

    const run = { name: 'runs.event', payload: { runId: 'run00001', pipelineId: 'pipe0001', event: { type: 'run', run: {} } } } as never;
    fake.context.emit(run);
    fake.context.emit(run);
    await vi.waitFor(async () => {
      const { items } = await service['chat.open']({ chatId: 'pipe0001' });
      expect(items.filter((item) => item.type === 'run')).toEqual([expect.objectContaining({ runId: 'run00001' })]);
    });

    await service['pipelines.optimize']({ pipelineId: 'pipe0001' });
    await fake.idle('pipe0001');
    expect(agent.starts[0]).toMatchObject({ cwd: realpathSync(folder), mode: 'acceptEdits' });
    expect(agent.prompts[0]).toContain('pipeline "Sample" (id pipe0001)');
    expect(agent.prompts[0]).toContain('Write a pipeline.yaml for this pipeline');
    expect(fake.items().find((item) => item.type === 'user')).toMatchObject({ text: 'Optimize into steps' });
    expect(fake.events.some((event) => event.name === 'pipelines.changed')).toBe(true);

    expect(await fake.tool('runs_undo').run({ pipelineId: 'pipe0001' }, new AbortController().signal)).toBe(CONFIRM_REPLY);
    expect(fake.items().filter((item) => item.type === 'confirm').at(-1)).toMatchObject({ title: 'Undo the last run of "Sample"', state: 'pending' });
    await service.closeAll();
  });

  it('asks for a key through a card, so no value passes through the chat', async () => {
    dataDir = mkdtempSync(join(tmpdir(), 'dashagent-chat-'));
    const agent = fakeAdapter();
    const fake = fakeContext(dataDir, agent.adapter);
    const service = createChatService(fake.context);
    await service['chat.send']({ chatId: 'app', text: 'Add my OpenAI key' });
    await fake.idle();

    const keysSet = fake.tool('keys_set');
    expect(Object.keys(keysSet.inputSchema['properties'] as object)).toEqual(['name', 'label']);
    // Even if the agent sends a value, it goes nowhere.
    expect(await keysSet.run({ name: 'OPENAI_API_KEY', label: 'OpenAI', value: 'sk-not-a-real-key' }, new AbortController().signal)).toBe(KEY_REPLY);
    const card = fake.items().find((item) => item.type === 'keyInput');
    expect(card).toMatchObject({ name: 'OPENAI_API_KEY', label: 'OpenAI', state: 'pending' });

    await service['chat.answer']({ chatId: 'app', requestId: (card as { requestId: string }).requestId, answer: { type: 'keyInput', saved: true } });
    expect(fake.items().filter((item) => item.type === 'keyInput').at(-1)).toMatchObject({ state: 'saved' });
    expect(fake.calls.some((call) => call.method === 'keys.set')).toBe(false);
    await service.closeAll();
    expect(readFileSync(join(dataDir, 'chats', 'app', 'current.jsonl'), 'utf8')).not.toContain('sk-not-a-real-key');
  });
});
