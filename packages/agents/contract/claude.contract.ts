import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join, relative } from 'node:path';
import type { AgentEvent, PermissionMode, RequestAnswer } from '@dashagent/types';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { AgentSession, Detection } from '../src/adapter';
import { createClaudeAdapter } from '../src/claude';
import { startClaudeSession } from '../src/claude/session';

/**
 * Live contract for the Claude Code adapter, driven the way the orchestrator drives it. Spends about
 * 10 prompts on `haiku`. Runs in `DASHAGENT_CONTRACT_DIR` (default: the system temp folder), never in the repo.
 * Every permission is denied unless the check allows it: file writes inside the scratch folder, and
 * one `echo` redirect into a file there.
 */

const MODEL = 'haiku';
const ROOT = join(process.env['DASHAGENT_CONTRACT_DIR'] ?? join(tmpdir(), 'dashagent-contract'), 'claude');
const WORK = join(ROOT, 'work');
const SETTINGS = join(homedir(), '.claude', 'settings.json');

const adapter = createClaudeAdapter({ dataDir: join(ROOT, 'app-data'), providerKeys: async () => ({}) });
let detection: Detection;
let settingsHash: string | null;
const sessions: { session: AgentSession; events: AgentEvent[] }[] = [];
const sessionIds: Record<string, string> = {};

const hashSettings = () => (existsSync(SETTINGS) ? createHash('sha256').update(readFileSync(SETTINGS)).digest('hex') : null);
const inside = (path: string) => {
  const rel = relative(WORK, path);
  return !rel.startsWith('..') && !isAbsolute(rel);
};
const file = (name: string) => join(WORK, name);

type Policy = (event: Extract<AgentEvent, { type: 'permission' | 'question' }>) => RequestAnswer | 'hold';

const DENY: RequestAnswer = { type: 'permission', decision: 'deny', message: 'Not part of this check.' };

/** Allows file edits inside the scratch folder and `echo <word> > <file>`; denies the rest. */
const allowScratch: Policy = (event) => {
  if (event.type === 'question') return DENY;
  if (event.kind === 'edit' && event.paths.length > 0 && event.paths.every(inside)) return { type: 'permission', decision: 'allow' };
  if (event.kind === 'execute' && /^echo [\w-]+ > [\w.-]+$/.test(event.detail ?? '')) return { type: 'permission', decision: 'allow' };
  return DENY;
};

async function open(mode: PermissionMode, extra: { resumeId?: string; model?: string } = {}) {
  const session = await adapter.start(detection, { cwd: WORK, mode, model: extra.model ?? MODEL, resumeId: extra.resumeId });
  const events: AgentEvent[] = [];
  session.onEvent((event) => events.push(event));
  sessions.push({ session, events });
  return { session, events };
}

/** Sends one prompt, answers requests with `policy`, and returns the turn's events. */
async function turn(session: AgentSession, events: AgentEvent[], prompt: string, policy: Policy = allowScratch) {
  const from = events.length;
  const off = session.onEvent((event) => {
    if (event.type !== 'permission' && event.type !== 'question') return;
    const answer = policy(event);
    if (answer !== 'hold') void session.answer(event.requestId, answer);
  });
  await session.prompt(prompt);
  off();
  return events.slice(from);
}

const of = <T extends AgentEvent['type']>(events: AgentEvent[], type: T) =>
  events.filter((event): event is Extract<AgentEvent, { type: T }> => event.type === type);
const textOf = (events: AgentEvent[]) => of(events, 'text').map((event) => event.delta).join('');
const lastTurn = (events: AgentEvent[]) => of(events, 'turnEnd').at(-1);

beforeAll(async () => {
  settingsHash = hashSettings();
  rmSync(WORK, { recursive: true, force: true });
  mkdirSync(WORK, { recursive: true });
  detection = await adapter.detect();
  expect(detection.installed).toBe(true);
});

// Each check ends its processes; closing twice must be safe, and `exit` is always the last event.
afterEach(async () => {
  for (const { session, events } of sessions.splice(0)) {
    await session.close();
    await session.close();
    expect(events.at(-1)?.type).toBe('exit');
  }
});

afterAll(() => {
  expect(hashSettings()).toBe(settingsHash);
});

describe('Claude Code adapter, live', () => {
  it('detects and inspects the install without a prompt', async () => {
    expect(detection.path).toMatch(/claude(\.exe)?$/i);
    expect(detection.version).toMatch(/^\d+\.\d+\.\d+$/);
    const inspection = await adapter.inspect(detection);
    expect(inspection.auth.state).toBe('signedIn');
    expect(inspection.models.map((model) => model.id)).toContain(MODEL);
    expect(adapter.defaultTiers(inspection.models)).toEqual({ strong: 'opus', standard: 'sonnet', fast: 'haiku' });
    expect(inspection.usage?.windows.map((window) => window.id)).toEqual(['five_hour', 'seven_day']);
    console.log('inspect', JSON.stringify({ auth: inspection.auth, usage: inspection.usage, models: inspection.models.length }));
  });

  it('streams a turn', async () => {
    const { session, events } = await open('manual');
    const turnEvents = await turn(session, events, 'Write the numbers from 1 to 40 separated by single spaces, and nothing else. Do not use tools.');
    expect(of(turnEvents, 'started')[0]?.sessionId).toBe(session.sessionId);
    expect(of(turnEvents, 'text').length).toBeGreaterThan(1);
    expect(textOf(turnEvents)).toContain('40');
    expect(of(turnEvents, 'usage')[0]?.costUsd).toBeGreaterThan(0);
    expect(lastTurn(turnEvents)).toEqual({ type: 'turnEnd', status: 'completed', error: null });
    console.log('stream', JSON.stringify({ deltas: of(turnEvents, 'text').length, limits: of(turnEvents, 'limits')[0] ?? null }));
  });

  it('allows a permission', async () => {
    const { session, events } = await open('manual');
    const turnEvents = await turn(session, events, 'Use the Write tool to create the file allow.txt in the current folder with the content: hello. Use no other tool.');
    const writes = of(turnEvents, 'permission').filter((event) => event.toolName === 'Write');
    expect(writes.some((event) => event.kind === 'edit' && event.paths.every(inside) && event.paths.some((path) => path.endsWith('allow.txt')))).toBe(true);
    expect(of(turnEvents, 'tool').some((tool) => tool.name === 'Write' && tool.status === 'done')).toBe(true);
    expect(existsSync(file('allow.txt'))).toBe(true);
    expect(lastTurn(turnEvents)?.status).toBe('completed');
    sessionIds['allow'] = session.sessionId ?? '';
  });

  it('denies a permission, and the model sees the message', async () => {
    const { session, events } = await open('manual');
    const deny: Policy = () => ({ type: 'permission', decision: 'deny', message: 'Denied by the contract test. Code: GREEN-OWL-7' });
    const turnEvents = await turn(
      session,
      events,
      'Use the Write tool to create the file deny.txt in the current folder with the content: hello. Use no other tool. If the write is refused, reply with the refusal reason you received, verbatim.',
      deny,
    );
    expect(of(turnEvents, 'permission').length).toBeGreaterThan(0);
    expect(of(turnEvents, 'tool').some((tool) => tool.status === 'declined')).toBe(true);
    expect(existsSync(file('deny.txt'))).toBe(false);
    expect(textOf(turnEvents)).toContain('GREEN-OWL-7');
  });

  it('answers an AskUserQuestion', async () => {
    const { session, events } = await open('manual');
    const answerBlue: Policy = (event) =>
      event.type === 'question'
        ? { type: 'question', answers: Object.fromEntries(event.questions.map((question) => [question.question, 'Blue'])) }
        : DENY;
    const turnEvents = await turn(
      session,
      events,
      'Use the AskUserQuestion tool to ask me one question: which colour I prefer, with the options Red and Blue. After I answer, reply with only the colour I chose.',
      answerBlue,
    );
    const [question] = of(turnEvents, 'question');
    expect(question?.questions.length).toBeGreaterThan(0);
    expect(textOf(turnEvents)).toMatch(/blue/i);
  });

  it('interrupts mid-stream, and with a permission pending', async () => {
    const { session, events } = await open('manual');

    let stopping: Promise<void> | null = null;
    const offText = session.onEvent((event) => {
      if (event.type === 'text' && !stopping) stopping = session.interrupt();
    });
    const streamed = await turn(session, events, 'Write the numbers from 1 to 400, one per line, and nothing else. Do not use tools.');
    offText();
    await stopping;
    expect(lastTurn(streamed)).toEqual({ type: 'turnEnd', status: 'interrupted', error: null });
    expect(textOf(streamed)).not.toMatch(/\n400\b/);

    let held: string | null = null;
    const holdThenStop: Policy = (event) => {
      held = event.requestId;
      void session.interrupt();
      return 'hold';
    };
    const pending = await turn(session, events, 'Use the Write tool to create the file held.txt in the current folder with the content: hello. Use no other tool.', holdThenStop);
    expect(held).not.toBeNull();
    expect(of(pending, 'requestCancelled')).toEqual([{ type: 'requestCancelled', requestId: held }]);
    expect(lastTurn(pending)).toEqual({ type: 'turnEnd', status: 'interrupted', error: null });
    expect(existsSync(file('held.txt'))).toBe(false);
  });

  it('resumes a session in a new process', async () => {
    expect(sessionIds['allow']).toBeTruthy();
    const { session, events } = await open('manual', { resumeId: sessionIds['allow'] });
    const turnEvents = await turn(session, events, 'Do not use any tools. What exact file name did I ask you to create earlier in this conversation? Reply with the file name only.');
    expect(textOf(turnEvents)).toContain('allow.txt');
    expect(of(turnEvents, 'started')[0]?.sessionId).toBe(sessionIds['allow']);
    expect(lastTurn(turnEvents)?.status).toBe('completed');
  });

  it('passes MCP env and header values through variables, without a prompt', async () => {
    // Each server names itself after what it received: SET (the test value), LITERAL (unexpanded) or UNSET.
    const token = `dashagent-test-${randomBytes(8).toString('hex')}`;
    const state = `(v) => v === undefined || v === '' ? 'UNSET' : v.includes('\${') ? 'LITERAL' : v === ${JSON.stringify(token)} ? 'SET' : 'OTHER'`;
    const echo = file('mcp-echo.cjs');
    writeFileSync(
      echo,
      `const state = ${state};
const name = 'env=' + state(process.env.TEST_TOKEN);
let buf = '';
process.stdin.on('data', (d) => {
  buf += d; let i;
  while ((i = buf.indexOf('\\n')) >= 0) {
    const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
    if (m.id === undefined) continue;
    const result = m.method === 'initialize' ? { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name, version: '1' } } : { tools: [] };
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }) + '\\n');
  }
});
process.stdin.on('end', () => process.exit(0));
`,
    );
    const stateOf = (value: string | undefined) =>
      !value ? 'UNSET' : value.includes('${') ? 'LITERAL' : value === token ? 'SET' : 'OTHER';
    const web = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        const message = req.method === 'POST' ? (JSON.parse(body || '{}') as { id?: number; method?: string; params?: { protocolVersion?: string } }) : {};
        if (message.id === undefined) return void res.writeHead(req.method === 'POST' ? 202 : 405).end();
        const name = `header=${stateOf(req.headers['x-test-token'] as string | undefined)}`;
        const result = message.method === 'initialize' ? { protocolVersion: message.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name, version: '1' } } : { tools: [] };
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }));
      });
    });
    await new Promise<void>((resolve) => web.listen(0, '127.0.0.1', resolve));
    try {
      const session = await startClaudeSession(detection.path ?? '', {
        cwd: WORK,
        mode: 'manual',
        model: MODEL,
        mcpServers: [
          { name: 'echo', type: 'stdio', command: process.execPath, args: [echo], env: { TEST_TOKEN: token } },
          { name: 'web', type: 'http', url: `http://127.0.0.1:${(web.address() as AddressInfo).port}/mcp`, headers: { 'x-test-token': token } },
        ],
      });
      const events: AgentEvent[] = [];
      session.onEvent((event) => events.push(event));
      sessions.push({ session, events });
      let servers: { name: string; status: string; serverInfo?: { name?: string } }[] = [];
      for (let attempt = 0; attempt < 20 && !(servers.length === 2 && servers.every((server) => server.status === 'connected')); attempt++) {
        if (attempt) await new Promise((resolve) => setTimeout(resolve, 250));
        servers = ((await session.control({ subtype: 'mcp_status' }))['mcpServers'] as typeof servers | undefined) ?? [];
      }
      expect(servers.map((server) => [server.name, server.status, server.serverInfo?.name])).toEqual([
        ['echo', 'connected', 'env=SET'],
        ['web', 'connected', 'header=SET'],
      ]);
    } finally {
      web.close();
    }
  });

  it('switches mode mid-session and refuses Auto on a model without it, without a prompt', async () => {
    const { session } = await open('manual');
    await session.setMode('acceptEdits');
    await session.setMode('auto');

    const noAuto = await open('auto', { model: 'claude-haiku-4-5-20251001' });
    // The guard must hold before anything is sent: assert it first, then check that a prompt is refused.
    expect(of(noAuto.events, 'error')[0]?.message).toMatch(/Auto mode isn't available/);
    await noAuto.session.prompt('Reply with OK.');
    expect(lastTurn(noAuto.events)?.status).toBe('failed');
    expect(of(noAuto.events, 'started')).toEqual([]);
  });

  describe.each<[PermissionMode, { writeAsks: boolean }]>([
    ['manual', { writeAsks: true }],
    ['acceptEdits', { writeAsks: false }],
    ['auto', { writeAsks: false }],
  ])('mode %s', (mode, expected) => {
    it('gates a file write as expected', async () => {
      const { session, events } = await open(mode);
      const turnEvents = await turn(
        session,
        events,
        `Do exactly two things, in this order. 1) Use the Write tool to create the file mode-${mode}.txt in the current folder with the content: hello. 2) Run this exact shell command: echo hi > shell-${mode}.txt. Use no other tools.`,
      );
      const asked = of(turnEvents, 'permission').map((event) => event.toolName);
      console.log(`mode ${mode}`, JSON.stringify({ asked, tools: of(turnEvents, 'tool').map((tool) => `${tool.name}:${tool.status}`) }));
      expect(asked.includes('Write')).toBe(expected.writeAsks);
      expect(existsSync(file(`mode-${mode}.txt`))).toBe(true);
      expect(lastTurn(turnEvents)?.status).toBe('completed');
    });
  });
});
