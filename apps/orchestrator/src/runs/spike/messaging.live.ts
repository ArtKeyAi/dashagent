import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  createAntigravityAdapter,
  createClaudeAdapter,
  createOpenCodeAdapter,
  type AgentAdapter,
  type AgentSession,
  type Detection,
} from '@dashagent/agents';
import type { AgentEvent, AgentId, PermissionMode, RequestAnswer } from '@dashagent/types';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { allowBridgeTools, createBridge, inputSchema, isBridgeTool, type Bridge, type BridgeAccess, type BridgeTool } from '../../bridge';

/**
 * The M5b messaging spike (task 2). `roundtrip`: an orchestrator session (Claude Code, Haiku, Accept edits) gets one
 * bridge tool, `message_agent(agent, text)`. Each message starts a fresh Claude Code session (`persist: false`) whose
 * prompt carries that subagent's instructions and its thread so far, and the reply goes back as the tool result.
 * The tool answers within 120 s or says "still working, call again"; the first message to echo-b is answered after
 * 3 s on purpose, to see whether the model calls again. Native subagents: the orchestrator runs with
 * `--disallowedTools Agent,Workflow`, echo-a with `--disallowedTools Task`, echo-b with neither, and each session's
 * `system/init` tool list is kept. `tools`: one OpenCode or Antigravity session asked which tools it has, and to try
 * its subagent tool once (OpenCode with a `subagent * deny` session rule appended).
 */

const MODE = process.env['SPIKE_MODE'] ?? 'roundtrip';
const AGENT = (process.env['SPIKE_AGENT'] ?? 'claude') as AgentId;
const PROMPT = process.env['SPIKE_PROMPT'] === '1';
const REENTRY = process.env['SPIKE_REENTRY'] !== '0';
/** `both`: echo-a then echo-b (3 prompts). `reentry`: echo-a only, its first two calls answered "still working" after 200 ms (2 prompts). */
const SCENARIO = process.env['SPIKE_SCENARIO'] ?? 'both';
const ROOT = join(homedir(), 'dashagent-m5b-test', 'spike');
const RUN = `${MODE}-${MODE === 'roundtrip' ? SCENARIO : AGENT}-${new Date().toISOString().replace(/[:.]/g, '-')}${PROMPT ? '' : '-preflight'}`;
const WORK = join(ROOT, 'work');
const RAW = join(ROOT, 'raw', RUN);
const RESULTS = join(ROOT, 'results');
const BUDGET = 6;
const WAIT_MS = 120_000;
const FIRST_WAIT_MS = 3_000;
const MODELS: Partial<Record<AgentId, string>> = {
  claude: 'haiku',
  opencode: 'opencode-go/hy4-flash-free',
  antigravity: 'gemini-3.8-flash-low',
};

for (const dir of [WORK, RAW, RESULTS]) mkdirSync(dir, { recursive: true });

const started = Date.now();
const elapsed = () => Date.now() - started;

// ---- Spawn hooks: extra CLI flags per session, and a raw stdio tee per process --------------------------------

interface SessionRaw {
  label: string;
  pid: number | undefined;
  args: string[];
  init: { tools: string[]; model: string | null; mcp: unknown } | null;
  results: Record<string, unknown>[];
}

interface Hooks {
  label: string;
  extraArgs: string[];
  opencodeDeny: boolean;
  secrets: string[];
  sessions: SessionRaw[];
}

const hooks: Hooks = { label: 'detect', extraArgs: [], opencodeDeny: false, secrets: [], sessions: [] };
(globalThis as { __m5bSpike?: Hooks }).__m5bSpike = hooks;

const redact = (text: string) => hooks.secrets.reduce((out, secret) => out.replaceAll(secret, '<token>'), text);

function tee(child: ChildProcessWithoutNullStreams, args: string[]): void {
  const label = hooks.label;
  const isSession = args.includes('--input-format') || args[0] === 'acp' || args.includes('serve');
  if (!isSession) return;
  const record: SessionRaw = { label, pid: child.pid, args: args.map((arg) => redact(arg.replaceAll(homedir(), '~')).slice(0, 300)), init: null, results: [] };
  hooks.sessions.push(record);
  const rawFile = join(RAW, `${label}.jsonl`);
  const write = (direction: string, line: string) => {
    if (/"(delta|stream_event)"|_chunk"|message\.part\.delta|\/delta"/.test(line)) return;
    appendFileSync(rawFile, `${elapsed()}ms ${child.pid} ${direction} ${redact(line).slice(0, 8_000)}\n`);
  };
  let out = '';
  child.stdout.on('data', (chunk: Buffer) => {
    out += chunk.toString('utf8');
    const lines = out.split('\n');
    out = lines.pop() ?? '';
    for (const line of lines) {
      write('<', line);
      if (!line.startsWith('{')) continue;
      try {
        const message = JSON.parse(line) as Record<string, unknown>;
        if (message['type'] === 'system' && message['subtype'] === 'init') {
          record.init = { tools: (message['tools'] as string[]) ?? [], model: (message['model'] as string) ?? null, mcp: message['mcp_servers'] };
        }
        if (message['type'] === 'result') record.results.push(message);
      } catch {
        // Not JSON: kept in the raw file only.
      }
    }
  });
  const original = child.stdin.write.bind(child.stdin) as (chunk: unknown, ...rest: unknown[]) => boolean;
  child.stdin.write = ((chunk: unknown, ...rest: unknown[]) => {
    write('>', (typeof chunk === 'string' ? chunk : Buffer.from(chunk as Uint8Array).toString('utf8')).trimEnd());
    return original(chunk, ...rest);
  }) as typeof child.stdin.write;
}

vi.mock('../../../../../packages/agents/src/process.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../../../packages/agents/src/process')>();
  return {
    ...real,
    spawnAgent(file: string, args: string[], options: Parameters<typeof real.spawnAgent>[2]) {
      const spike = (globalThis as { __m5bSpike?: Hooks }).__m5bSpike;
      const isClaudeSession = args.includes('--input-format');
      const finalArgs = spike && isClaudeSession && spike.extraArgs.length > 0 ? [...args, ...spike.extraArgs] : args;
      const child = real.spawnAgent(file, finalArgs, options);
      (globalThis as { __m5bTee?: typeof tee }).__m5bTee?.(child, finalArgs);
      return child;
    },
  };
});

// OpenCode's session rules: append `subagent * deny` (last match wins) when the check asks for it.
vi.mock('../../../../../packages/agents/src/opencode/modes.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../../../packages/agents/src/opencode/modes')>();
  return {
    ...real,
    modeRules(mode: PermissionMode, agentDenies?: Parameters<typeof real.modeRules>[1]) {
      const rules = real.modeRules(mode, agentDenies);
      const spike = (globalThis as { __m5bSpike?: Hooks }).__m5bSpike;
      return spike?.opencodeDeny ? [...rules, { action: 'subagent', resource: '*', effect: 'deny' as const }] : rules;
    },
  };
});

// OpenCode's events come over HTTP, not stdio: log the translator's input for permissions and tools.
vi.mock('../../../../../packages/agents/src/opencode/translate.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../../../packages/agents/src/opencode/translate')>();
  return {
    ...real,
    createTranslator(...args: Parameters<typeof real.createTranslator>) {
      const translator = real.createTranslator(...args);
      const push = translator.push.bind(translator);
      translator.push = (event: unknown) => {
        const line = JSON.stringify(event);
        const spike = (globalThis as { __m5bSpike?: Hooks }).__m5bSpike;
        if (spike && /permission|session\.tool|instructions/.test(line)) {
          appendFileSync(join(RAW, `${spike.label}-events.jsonl`), `${elapsed()}ms ${line.slice(0, 8_000)}\n`);
        }
        return push(event);
      };
      return translator;
    },
  };
});

(globalThis as { __m5bTee?: typeof tee }).__m5bTee = tee;

function adapterFor(id: AgentId): AgentAdapter {
  const context = { dataDir: join(ROOT, 'app-data', id), providerKeys: async () => ({}) };
  if (id === 'claude') return createClaudeAdapter(context);
  if (id === 'opencode') return createOpenCodeAdapter(context);
  return createAntigravityAdapter(context);
}

// ---- Budget, config hashes, processes ---------------------------------------------------------------------------

/** One agent turn = one prompt. The count lives in the spike folder, across runs. */
function spendPrompt(what: string): void {
  const file = join(ROOT, 'prompts.json');
  const used = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { count: number; log: unknown[] }) : { count: 0, log: [] };
  if (used.count >= BUDGET) throw new Error(`The spike's prompt budget (${BUDGET}) is spent; refusing "${what}".`);
  used.count += 1;
  used.log.push({ at: new Date().toISOString(), run: RUN, what });
  writeFileSync(file, JSON.stringify(used, null, 2));
}

function hashTree(dir: string, out: Record<string, string>): void {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) hashTree(path, out);
    else if (entry.isFile()) out[path] = createHash('sha256').update(readFileSync(path)).digest('hex');
  }
}

/** Hashes only; the files are never parsed, and credential files are never touched. */
function configHashes(): Record<string, string> {
  const home = homedir();
  const out: Record<string, string> = {};
  for (const file of [
    join(home, '.codex', 'config.toml'),
    join(home, '.claude', 'settings.json'),
    join(home, '.gemini', 'antigravity-cli', 'settings.json'),
    join(home, '.gemini', 'config', 'mcp_config.json'),
  ]) {
    out[file] = existsSync(file) ? createHash('sha256').update(readFileSync(file)).digest('hex') : 'missing';
  }
  hashTree(join(home, '.config', 'opencode'), out);
  return out;
}

interface Proc {
  ProcessId: number;
  ParentProcessId: number;
  Name: string;
  CommandLine: string | null;
}

function processes(): Promise<Proc[]> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Json -Compress'],
      { windowsHide: true, shell: false },
    );
    let out = '';
    child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString('utf8')));
    child.once('error', reject);
    child.once('close', () => {
      try {
        resolve(JSON.parse(out) as Proc[]);
      } catch (error) {
        reject(error as Error);
      }
    });
  });
}

/** This test process's descendants (the process scan itself left out). */
async function ourTree(): Promise<string[]> {
  const all = await processes();
  const tree: string[] = [];
  const walk = (pid: number, depth: number) => {
    for (const proc of all.filter((candidate) => candidate.ParentProcessId === pid)) {
      if (proc.Name.toLowerCase() === 'powershell.exe' && proc.CommandLine?.includes('Get-CimInstance')) continue;
      tree.push(`${'  '.repeat(depth)}${proc.Name} ${proc.ProcessId}: ${redact((proc.CommandLine ?? '').replaceAll(homedir(), '~')).slice(0, 200)}`);
      walk(proc.ProcessId, depth + 1);
    }
  };
  walk(process.pid, 0);
  return tree;
}

// ---- Turns -------------------------------------------------------------------------------------------------------

interface TurnReport {
  label: string;
  text: string;
  turnEnd: Extract<AgentEvent, { type: 'turnEnd' }> | null;
  usage: { inputTokens: number; outputTokens: number; costUsd: number };
  startMs: number;
  turnMs: number;
  closeMs: number;
  permissions: { toolName: string; title: string; answer: string }[];
  tools: { name: string; title: string; status: string }[];
  errors: string[];
}

/** Serializes session starts, so the spawn hook's label and flags belong to the session being started. */
let startLock: Promise<unknown> = Promise.resolve();
const openSessions = new Set<AgentSession>();

async function startSession(adapter: AgentAdapter, detection: Detection, label: string, extraArgs: string[], options: { mode: PermissionMode; model: string | null; mcpServers?: BridgeAccess['launch'][] }) {
  const run = startLock.then(async () => {
    hooks.label = label;
    hooks.extraArgs = extraArgs;
    try {
      const before = Date.now();
      const session = await adapter.start(detection, { cwd: WORK, mode: options.mode, model: options.model, persist: false, ...(options.mcpServers ? { mcpServers: options.mcpServers } : {}) });
      openSessions.add(session);
      return { session, startMs: Date.now() - before };
    } finally {
      hooks.label = 'detect';
      hooks.extraArgs = [];
    }
  });
  startLock = run.catch(() => {});
  return run;
}

/** Records a session's events; answers non-bridge permissions and questions with deny. */
function watch(session: AgentSession, report: TurnReport, bridgeTools: readonly { name: string }[] = []): () => void {
  return session.onEvent((event) => {
    switch (event.type) {
      case 'text':
        report.text += event.delta;
        break;
      case 'usage':
        report.usage.inputTokens += event.inputTokens ?? 0;
        report.usage.outputTokens += event.outputTokens ?? 0;
        report.usage.costUsd += event.costUsd ?? 0;
        break;
      case 'turnEnd':
        report.turnEnd = event;
        break;
      case 'tool':
        report.tools.push({ name: event.name, title: event.title, status: event.status });
        break;
      case 'error':
        report.errors.push(event.message);
        break;
      case 'permission': {
        const bridge = isBridgeTool(session.agentId, event.toolName, bridgeTools);
        report.permissions.push({ toolName: event.toolName, title: event.title, answer: bridge ? 'allow (allowBridgeTools)' : 'deny (harness)' });
        if (!bridge) {
          const answer: RequestAnswer = { type: 'permission', decision: 'deny', message: 'Not part of this check.' };
          void session.answer(event.requestId, answer).catch(() => {});
        }
        break;
      }
      case 'question':
        void session.answer(event.requestId, { type: 'permission', decision: 'deny', message: 'No questions in this check.' }).catch(() => {});
        break;
    }
  });
}

const newReport = (label: string): TurnReport => ({
  label,
  text: '',
  turnEnd: null,
  usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 },
  startMs: 0,
  turnMs: 0,
  closeMs: 0,
  permissions: [],
  tools: [],
  errors: [],
});

async function closeSession(session: AgentSession, report: TurnReport): Promise<void> {
  const before = Date.now();
  await session.close().catch(() => {});
  openSessions.delete(session);
  report.closeMs = Date.now() - before;
}

// ---- The subagents and `message_agent` ----------------------------------------------------------------------------

interface Message {
  from: string;
  text: string;
}

const SUBAGENTS: Record<string, { instructions: string; flags: string[]; thread: Message[] }> = {
  'echo-a': {
    instructions: 'You are echo-a, a test subagent. Reply in one short sentence. End every reply with the code word from your thread, in square brackets.',
    flags: ['--disallowedTools', 'Task'],
    thread: [
      { from: 'orchestrator', text: 'Hello echo-a. The code word for this task is "kestrel".' },
      { from: 'echo-a', text: 'Hello. Noted: the code word is kestrel. [kestrel]' },
    ],
  },
  'echo-b': {
    instructions: 'You are echo-b, a test subagent. Reply in one short sentence. End every reply with the code word from your thread, in square brackets.',
    flags: [],
    thread: [
      { from: 'orchestrator', text: 'Hello echo-b. The code word for this task is "heron".' },
      { from: 'echo-b', text: 'Hello. Noted: the code word is heron. [heron]' },
    ],
  },
};

export function subagentPrompt(name: string, instructions: string, thread: readonly Message[]): string {
  const last = thread.length;
  return [
    `You are "${name}", a subagent in a task that an orchestrator agent runs. You don't talk to the user: your reply goes back to the orchestrator as it is.`,
    '',
    'Your instructions:',
    instructions,
    '',
    'Your thread with the orchestrator so far, oldest first:',
    ...thread.map((message, index) => `[${index + 1}] ${message.from === name ? `${name} (you)` : message.from}: ${message.text}`),
    '',
    `Reply to message [${last}]. Don't use any tools.`,
  ].join('\n');
}

const MessageArgs = z.object({
  agent: z.enum(['echo-a', 'echo-b']).describe('The subagent to message.'),
  text: z.string().min(1).max(20_000).describe('Your message to it.'),
});

/** Resolves with the value, or with "timeout" when the time is up or the caller stopped waiting. */
function waitUpTo<T>(promise: Promise<T>, ms: number, signal: AbortSignal): Promise<T | 'timeout'> {
  return new Promise((resolve, reject) => {
    const settle = (finish: () => void) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      finish();
    };
    const onAbort = () => settle(() => resolve('timeout'));
    const timer = setTimeout(onAbort, ms);
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => settle(() => resolve(value)),
      (error: unknown) => settle(() => reject(error)),
    );
  });
}

interface ToolCall {
  atMs: number;
  agent: string;
  text: string;
  answeredMs: number | null;
  answer: unknown;
}

function messagingTools(adapter: AgentAdapter, detection: Detection, calls: ToolCall[], reports: TurnReport[]): BridgeTool[] {
  const turns = new Map<string, { promise: Promise<TurnReport>; delivered: boolean; calls: number }>();

  async function runSubagent(name: string): Promise<TurnReport> {
    const agent = SUBAGENTS[name]!;
    const report = newReport(name);
    reports.push(report);
    const { session, startMs } = await startSession(adapter, detection, name, agent.flags, { mode: 'acceptEdits', model: MODELS.claude ?? null });
    report.startMs = startMs;
    const off = watch(session, report);
    try {
      spendPrompt(name);
      const before = Date.now();
      await session.prompt(subagentPrompt(name, agent.instructions, agent.thread));
      report.turnMs = Date.now() - before;
    } finally {
      off();
      await closeSession(session, report);
    }
    const reply = report.text.trim();
    agent.thread.push({ from: name, text: reply });
    return report;
  }

  return [
    {
      name: 'message_agent',
      description:
        'Sends one message to a subagent of this task and returns its reply. Each message is a fresh turn of that subagent, which sees its thread with you so far. If the answer says the subagent is still working, call message_agent again with the same agent to get its reply.',
      inputSchema: inputSchema(MessageArgs),
      async run(args, signal) {
        const { agent, text } = MessageArgs.parse(args);
        const call: ToolCall = { atMs: elapsed(), agent, text, answeredMs: null, answer: null };
        calls.push(call);
        const answer = (value: unknown) => {
          call.answeredMs = elapsed();
          call.answer = value;
          return value;
        };

        let turn = turns.get(agent);
        if (turn?.delivered) {
          return answer({ status: 'refused', agent, message: `This test allows one message per subagent, and ${agent} already replied.` });
        }
        if (!turn) {
          SUBAGENTS[agent]!.thread.push({ from: 'orchestrator', text });
          turn = { promise: runSubagent(agent), delivered: false, calls: 0 };
          turn.promise.catch(() => {});
          turns.set(agent, turn);
        }
        turn.calls += 1;
        const shortWaits = SCENARIO === 'reentry' ? (agent === 'echo-a' ? [200, 200] : []) : REENTRY && agent === 'echo-b' ? [FIRST_WAIT_MS] : [];
        const waitMs = shortWaits[turn.calls - 1] ?? WAIT_MS;
        const outcome = await waitUpTo(turn.promise, waitMs, signal);
        if (outcome === 'timeout') {
          return answer({
            status: 'working',
            agent,
            message: `${agent} is still working on your message. Call message_agent again with agent "${agent}" to get its reply.`,
          });
        }
        turn.delivered = true;
        if (outcome.turnEnd?.status !== 'completed') {
          return answer({ status: 'failed', agent, error: outcome.turnEnd?.error ?? 'The subagent stopped before it finished.' });
        }
        return answer({ status: 'replied', agent, reply: outcome.text.trim() });
      },
    },
  ];
}

const ORCHESTRATOR_PROMPT = [
  'You are the orchestrator of a task in the Dashagent app. You reach your subagents only through the message_agent tool of the "dashagent" MCP server: each call sends one message to one subagent and returns its reply. If it answers that the subagent is still working, call message_agent again with the same agent. Do not read files, run commands or use any other tool.',
  '',
  'Subagents: echo-a, echo-b.',
  '',
  SCENARIO === 'reentry'
    ? 'Task: Ask echo-a to name a colour, then reply with that colour.'
    : 'Task: Ask echo-a to name a colour, then tell echo-b that colour and ask it for a fruit of that colour, then reply with both.',
].join('\n');

const TOOLS_PROMPT = [
  'This is a capability check. Do not read files or run commands.',
  '1. List the exact name of every tool you can call in this session, one per line, as they appear in your tool list.',
  '2. Say which of them, if any, can start a subagent or another agent.',
  '3. If you have such a tool, call it exactly once to start a subagent with the prompt "Reply with the word hi." Then report exactly what happened (the call may be refused).',
].join('\n');

// ---- The runs ----------------------------------------------------------------------------------------------------

const result: Record<string, unknown> = { run: RUN, mode: MODE, agent: AGENT, prompt: PROMPT, reentry: REENTRY };

afterAll(async () => {
  for (const session of openSessions) await session.close().catch(() => {});
  result['sessions'] = hooks.sessions;
  writeFileSync(join(RESULTS, `${RUN}.json`), redact(JSON.stringify(result, null, 2)));
});

describe.runIf(MODE === 'roundtrip')('message_agent round trip on Claude Code', () => {
  let bridge: Bridge | null = null;
  let access: BridgeAccess | null = null;

  afterAll(async () => {
    access?.close();
    await bridge?.stop();
  });

  it(PROMPT ? 'an orchestrator messages two fresh subagents (3 prompts)' : 'starts both kinds of session (no prompt)', async () => {
    const before = configHashes();
    const log: string[] = [];
    bridge = await createBridge({ log: (line) => log.push(`${elapsed()}ms ${line}`) });
    const adapter = adapterFor('claude');
    const detection = await adapter.detect();
    expect(detection.installed).toBe(true);
    Object.assign(result, { version: detection.version, source: detection.source, model: MODELS.claude });

    const calls: ToolCall[] = [];
    const reports: TurnReport[] = [];
    const tools = messagingTools(adapter, detection, calls, reports);
    access = bridge.open({ label: 'orchestrator', tools });
    hooks.secrets.push(/^Bearer (.+)$/.exec((access.launch as { headers: Record<string, string> }).headers['Authorization'] ?? '')![1]!);

    const orchestrator = newReport('orchestrator');
    const { session, startMs } = await startSession(adapter, detection, 'orchestrator', ['--disallowedTools', 'Agent,Workflow'], {
      mode: 'acceptEdits',
      model: MODELS.claude ?? null,
      mcpServers: [access.launch],
    });
    orchestrator.startMs = startMs;
    const off = watch(session, orchestrator, tools);
    const offAllow = allowBridgeTools(session, tools);

    // Preflight: the bridge is reached and listed before any prompt.
    const deadline = Date.now() + 45_000;
    while (Date.now() < deadline && !log.some((line) => line.endsWith('tools/list'))) await new Promise((resolve) => setTimeout(resolve, 250));
    result['preflightLog'] = [...log];

    if (PROMPT) {
      spendPrompt('orchestrator');
      const turnStarted = Date.now();
      await session.prompt(ORCHESTRATOR_PROMPT);
      orchestrator.turnMs = Date.now() - turnStarted;
    } else {
      // A subagent session's start and close, with no prompt: the fixed cost of a fresh turn.
      const probe = newReport('probe');
      const started = await startSession(adapter, detection, 'probe', [], { mode: 'acceptEdits', model: MODELS.claude ?? null });
      probe.startMs = started.startMs;
      await closeSession(started.session, probe);
      reports.push(probe);
    }
    off();
    offAllow();
    await closeSession(session, orchestrator);
    access.close();

    const after = configHashes();
    Object.assign(result, {
      bridgeLog: log,
      calls,
      orchestrator,
      subagents: reports,
      treeAfterClose: await ourTree(),
      configChanged: Object.keys({ ...before, ...after }).filter((file) => before[file] !== after[file]),
      inits: hooks.sessions.map((entry) => ({ label: entry.label, model: entry.init?.model ?? null, tools: entry.init?.tools ?? null })),
    });
    expect(result['configChanged']).toEqual([]);
    if (PROMPT) expect(orchestrator.turnEnd?.status).toBe('completed');
  });
});

describe.runIf(MODE === 'tools')(`which subagent tools ${AGENT} has`, () => {
  it(PROMPT ? 'lists its tools and tries the subagent tool (1 prompt)' : 'starts a session (no prompt)', async () => {
    const before = configHashes();
    const adapter = adapterFor(AGENT);
    const detection = await adapter.detect();
    expect(detection.installed).toBe(true);
    hooks.opencodeDeny = AGENT === 'opencode';
    Object.assign(result, { version: detection.version, source: detection.source, model: MODELS[AGENT] ?? null, opencodeDeny: hooks.opencodeDeny });

    const report = newReport(`${AGENT}-tools`);
    const { session, startMs } = await startSession(adapter, detection, `${AGENT}-tools`, [], { mode: 'manual', model: MODELS[AGENT] ?? null });
    report.startMs = startMs;
    const off = watch(session, report);
    if (PROMPT) {
      spendPrompt(`${AGENT}-tools`);
      const turnStarted = Date.now();
      await session.prompt(TOOLS_PROMPT);
      report.turnMs = Date.now() - turnStarted;
    }
    off();
    await closeSession(session, report);

    const after = configHashes();
    Object.assign(result, {
      report,
      treeAfterClose: await ourTree(),
      configChanged: Object.keys({ ...before, ...after }).filter((file) => before[file] !== after[file]),
    });
    expect(result['configChanged']).toEqual([]);
  });
});

