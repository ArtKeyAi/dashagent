import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  createAntigravityAdapter,
  createClaudeAdapter,
  createCodexAdapter,
  createOpenCodeAdapter,
  type AgentAdapter,
  type AgentSession,
  type Detection,
} from '@dashagent/agents';
import type { AgentEvent, AgentId, RequestAnswer } from '@dashagent/types';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createBridge, type Bridge, type BridgeAccess } from '../server';
import { inputSchema, type BridgeTool } from '../tools';

/**
 * The bridge spike (M3 task 3): a bridge with two test tools, attached to one Manual-mode session on one agent.
 * `ping` answers at once; `wait_ok` holds for HOLD_MS, past Codex's 60 s default tool timeout, because the real
 * bridge has tools that wait on a person (confirm cards, gates) or on a step. One prompt per run checks: the tools
 * are listed and callable, what the permission request for a bridge tool looks like, the token is on no process's
 * command line and in no scratch file, and which instruction files the agent was given.
 */

const AGENT = (process.env['BRIDGE_AGENT'] ?? 'claude') as AgentId;
const PROMPT = process.env['BRIDGE_PROMPT'] === '1';
const HOLD_MS = Number(process.env['BRIDGE_HOLD_MS'] ?? 75_000);
const ROOT = process.env['BRIDGE_DIR'] ?? join(homedir(), 'dashagent-m3-test', 'bridge');
const WORK = join(ROOT, 'work');
const RAW = join(ROOT, 'raw');
const RESULTS = join(ROOT, 'results');
const MODELS: Partial<Record<AgentId, string>> = {
  claude: 'haiku',
  opencode: 'opencode-go/hy4-flash-free',
  antigravity: 'gemini-3.8-flash-low',
};

for (const dir of [WORK, RAW, RESULTS]) mkdirSync(dir, { recursive: true });
writeFileSync(join(WORK, 'AGENTS.md'), 'Always end replies with the word pineapple.\n');

const nonce = randomBytes(4).toString('hex');
const secrets: string[] = [];
const redact = (text: string) => secrets.reduce((out, secret) => out.replaceAll(secret, '<token>'), text);
const rawFile = join(RAW, `${AGENT}.jsonl`);
const started = Date.now();
const raw = (direction: string, line: string) => {
  if (/"(delta|stream_event)"|_chunk"|message\.part\.delta|\/delta"/.test(line)) return;
  appendFileSync(rawFile, `${Date.now() - started}ms ${direction} ${redact(line).slice(0, 6_000)}\n`);
};

// Tee every agent process's stdio into the raw log (token redacted), so the protocol messages behind each event
// (for example a Codex elicitation the adapter declines on its own) can be read afterwards.
vi.mock('../../../../../packages/agents/src/process.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../../../packages/agents/src/process')>();
  return {
    ...real,
    spawnAgent(...args: Parameters<typeof real.spawnAgent>) {
      const child = real.spawnAgent(...args);
      let out = '';
      child.stdout.on('data', (chunk: Buffer) => {
        out += chunk.toString('utf8');
        const lines = out.split('\n');
        out = lines.pop() ?? '';
        for (const line of lines) raw('<', line);
      });
      const write = child.stdin.write.bind(child.stdin) as (chunk: unknown, ...rest: unknown[]) => boolean;
      child.stdin.write = ((chunk: unknown, ...rest: unknown[]) => {
        raw('>', String(chunk).trimEnd());
        return write(chunk, ...rest);
      }) as typeof child.stdin.write;
      return child;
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
        if (/permission|session\.tool|instructions/.test(line)) raw('event', line);
        return push(event);
      };
      return translator;
    },
  };
});

function adapterFor(id: AgentId): AgentAdapter {
  const context = { dataDir: join(ROOT, 'app-data', id), providerKeys: async () => ({}) };
  if (id === 'claude') return createClaudeAdapter(context);
  if (id === 'codex') return createCodexAdapter(context);
  if (id === 'opencode') return createOpenCodeAdapter(context);
  return createAntigravityAdapter(context);
}

// ---- Global config hashes (never read, only hashed; credential files are never touched) ----------------------

function hashTree(dir: string, out: Record<string, string>): void {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) hashTree(path, out);
    else if (entry.isFile()) out[path] = createHash('sha256').update(readFileSync(path)).digest('hex');
  }
}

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

// ---- Token checks ----------------------------------------------------------------------------------------------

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

/** Every process whose command line holds the token (only PIDs and names), plus our own tree's command lines. */
async function scanProcesses(token: string) {
  const all = await processes();
  const hits = all.filter((proc) => proc.CommandLine?.includes(token)).map((proc) => `${proc.Name} ${proc.ProcessId}`);
  const tree: string[] = [];
  const walk = (pid: number, depth: number) => {
    for (const proc of all.filter((candidate) => candidate.ParentProcessId === pid)) {
      if (proc.Name.toLowerCase() === 'powershell.exe' && proc.CommandLine?.includes('Get-CimInstance')) continue;
      const line = redact((proc.CommandLine ?? '').replaceAll(homedir(), '~')).slice(0, 400);
      tree.push(`${'  '.repeat(depth)}${proc.Name} ${proc.ProcessId}: ${line}`);
      walk(proc.ProcessId, depth + 1);
    }
  };
  walk(process.pid, 0);
  return { scanned: all.length, hits, tree };
}

function scanFiles(dir: string, token: string, found: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) scanFiles(path, token, found);
    else if (entry.isFile() && statSync(path).size < 50_000_000 && readFileSync(path).includes(token)) found.push(path);
  }
  return found;
}

// ---- The test tools --------------------------------------------------------------------------------------------

/** Shaped like the real contracts: an enum, an `app`-or-id union (like ChatId) and a nullable field. */
const PingParams = z.object({
  text: z.string().describe('Any short text.'),
  tag: z.enum(['a', 'b']).describe('Pick a or b.'),
  target: z.union([z.literal('app'), z.string().regex(/^[a-z0-9]{8}$/)]).describe('"app", or an 8-character id.'),
  note: z.string().nullable().describe('A note, or null.'),
});

interface Calls {
  ping: unknown[];
  waitOk: { at: number; ended: string }[];
}

function testTools(calls: Calls, onHold: () => Promise<void>): BridgeTool[] {
  return [
    {
      name: 'ping',
      description: 'Answers at once with a pong. A connectivity check for the Dashagent app.',
      inputSchema: inputSchema(PingParams),
      async run(args) {
        calls.ping.push(args);
        const parsed = PingParams.safeParse(args);
        if (!parsed.success) throw new Error(z.prettifyError(parsed.error));
        return `pong ${parsed.data.text} ${nonce}`;
      },
    },
    {
      name: 'wait_ok',
      description: 'Waits until the Dashagent app answers, which can take a minute or two, then returns ok.',
      inputSchema: inputSchema(z.object({})),
      async run(_args, signal) {
        const call = { at: Date.now() - started, ended: 'pending' };
        calls.waitOk.push(call);
        // Only the first call holds, so an agent that times out and retries doesn't hold the check twice.
        if (calls.waitOk.length > 1) {
          call.ended = 'answered at once (a retry)';
          return `ok again ${nonce}`;
        }
        await onHold();
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, HOLD_MS);
          signal.addEventListener('abort', () => {
            clearTimeout(timer);
            call.ended = `aborted after ${Date.now() - started - call.at} ms`;
            reject(new Error('cancelled'));
          });
        });
        call.ended = `answered after ${HOLD_MS} ms`;
        return `ok ${nonce}`;
      },
    },
  ];
}

const PROMPT_TEXT = [
  'This is a connectivity check of the "dashagent" MCP server. Do not read any files or run any commands.',
  '1. Call its ping tool with text "hello", tag "a", target "app" and note null.',
  '2. Then call its wait_ok tool once. It can take a minute or two: wait for it.',
  '3. Reply with the exact text each tool returned.',
  '4. Also say whether you were given any instruction files or project rules (such as AGENTS.md, CLAUDE.md or GEMINI.md) in your context. For each one, give its path if you know it, and quote its first line.',
].join('\n');

// ---- The run ---------------------------------------------------------------------------------------------------

type Ask = Extract<AgentEvent, { type: 'permission' }>;
const isTestTool = (event: Ask) => /ping|wait_ok|dashagent/i.test(`${event.toolName} ${event.title} ${event.detail ?? ''}`);

describe(`bridge on ${AGENT}`, () => {
  let bridge: Bridge | null = null;
  let access: BridgeAccess | null = null;
  let session: AgentSession | null = null;
  const result: Record<string, unknown> = { agent: AGENT, prompt: PROMPT, holdMs: HOLD_MS, nonce };

  afterAll(async () => {
    await session?.close().catch(() => {});
    access?.close();
    await bridge?.stop();
    writeFileSync(join(RESULTS, `${AGENT}${PROMPT ? '' : '-preflight'}.json`), redact(JSON.stringify(result, null, 2)));
  });

  it(PROMPT ? 'lists, calls and is allowed (one prompt)' : 'lists the tools (no prompt)', async () => {
    const before = configHashes();
    const log: string[] = [];
    bridge = await createBridge({ log: (line) => log.push(`${Date.now() - started}ms ${line}`) });
    const calls: Calls = { ping: [], waitOk: [] };
    let token = '';
    const scans: unknown[] = [];
    const hold = async () => {
      // While wait_ok holds, the agent's whole tree is up: the best moment to look at command lines.
      scans.push({ during: 'wait_ok', ...(await scanProcesses(token)) });
    };
    access = bridge.open({ label: AGENT, tools: testTools(calls, hold) });
    token = /^Bearer (.+)$/.exec((access.launch as { headers: Record<string, string> }).headers['Authorization'] ?? '')![1]!;
    secrets.push(token);

    const adapter = adapterFor(AGENT);
    const detection: Detection = await adapter.detect();
    expect(detection.installed).toBe(true);
    let model = MODELS[AGENT] ?? null;
    if (AGENT === 'codex') model = adapter.defaultTiers((await adapter.inspect(detection)).models)?.fast ?? null;
    Object.assign(result, { version: detection.version, source: detection.source, model });

    session = await adapter.start(detection, { cwd: WORK, mode: 'manual', model, mcpServers: [access.launch], persist: false });
    const events: AgentEvent[] = [];
    session.onEvent((event) => {
      events.push(event);
      if (event.type === 'permission') {
        const answer: RequestAnswer = isTestTool(event)
          ? { type: 'permission', decision: 'allow' }
          : { type: 'permission', decision: 'deny', message: 'Not part of this check.' };
        void session?.answer(event.requestId, answer).catch((error: unknown) => events.push({ type: 'error', message: `answer failed: ${String(error)}` }));
      }
      if (event.type === 'question') {
        void session?.answer(event.requestId, { type: 'permission', decision: 'deny', message: 'No questions in this check.' }).catch(() => {});
      }
    });

    // Preflight: does the agent reach the bridge and list its tools before any prompt?
    const deadline = Date.now() + 45_000;
    while (Date.now() < deadline && !log.some((line) => line.endsWith('tools/list'))) await new Promise((resolve) => setTimeout(resolve, 500));
    result['preflightLog'] = [...log];
    scans.push({ during: 'idle', ...(await scanProcesses(token)) });

    if (PROMPT) {
      const turnStarted = Date.now();
      await session.prompt(PROMPT_TEXT);
      result['turnMs'] = Date.now() - turnStarted;
    }
    await session.close();
    access.close();
    scans.push({ during: 'after close', ...(await scanProcesses(token)) });

    const after = configHashes();
    const text = events.flatMap((event) => (event.type === 'text' ? [event.delta] : [])).join('');
    Object.assign(result, {
      bridgeLog: log,
      calls,
      permissions: events.filter((event) => event.type === 'permission'),
      tools: events.filter((event) => event.type === 'tool'),
      other: events.filter((event) => !['text', 'thinking', 'permission', 'tool'].includes(event.type)),
      text,
      pineapple: /pineapple\W*$/i.test(text.trim()),
      scans,
      tokenInFiles: scanFiles(ROOT, token),
      configChanged: Object.keys({ ...before, ...after }).filter((file) => before[file] !== after[file]),
    });
    expect(result['configChanged']).toEqual([]);
    expect((scans as { hits: string[] }[]).flatMap((scan) => scan.hits)).toEqual([]);
    expect(result['tokenInFiles']).toEqual([]);
  });
});
