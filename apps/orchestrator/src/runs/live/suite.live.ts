import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { cpSync, existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createAntigravityAdapter, createCodexAdapter, createOpenCodeAdapter, type AgentAdapter } from '@dashagent/agents';
import type { EventOf, OrchestratorEvents, RunInfo, SuiteDetail } from '@dashagent/types';
import { describe, expect, it } from 'vitest';
import { createService } from '../../service';
import { defaultSettings, type SettingsStore } from '../../settings';
import { saveSetup } from '../../suites/setup';

/**
 * M6d's live checks on real agents (run by hand, never in CI):
 *   $env:SUITE_LIVE='gate'; $env:SUITE_AGENT='codex'; pnpm --filter @dashagent/orchestrator exec vitest run --config src/runs/live/vitest.config.ts
 * `gate`: one default run (the SOP) of the synthetic blog example on the agent, which must finish with a complete
 * bundle. SUITE_AGENT is codex (GPT-6-Luna medium), opencode (a free model) or antigravity. DASHAGENT_DATA_DIR and
 * DASHAGENT_SUITES_DIR must point at scratch folders. The global agent configs are hashed before and after.
 * `proxy` (task 3): the sales example's `draft-outreach` in Auto, its fake MCP servers behind the app's proxy, with
 * canary keys. Reads run with no card; `send_email` is held as a gate with nothing at the sink until it's approved
 * through `runs.decide`, then reaches the sink once; no canary is in any file under the data folder (agent configs,
 * run logs), any process's command line while the call is held, or any agent session's env and MCP config.
 */

const MODE = process.env['SUITE_LIVE'] ?? 'gate';
const AGENT = process.env['SUITE_AGENT'] ?? 'codex';
const MODEL: Record<string, string> = { codex: 'gpt-6-luna@medium', opencode: 'opencode/seaglass-alpha-free', antigravity: 'gemini-4-neon-medium' };
const required = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error('Set DASHAGENT_DATA_DIR and DASHAGENT_SUITES_DIR to scratch folders.');
  return value;
};
const DATA = required('DASHAGENT_DATA_DIR');
const SUITES = required('DASHAGENT_SUITES_DIR');
const RESULTS = join(DATA, '..', `results-${MODE}-${AGENT}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
const EXAMPLES = join(__dirname, '..', '..', '..', '..', '..', 'packages', 'suite', 'examples');

const CONFIGS = [
  join(homedir(), '.claude', 'settings.json'),
  join(homedir(), '.codex', 'config.toml'),
  join(homedir(), '.config', 'opencode', 'opencode.json'),
  join(homedir(), '.config', 'opencode', 'opencode.jsonc'),
  join(homedir(), '.gemini', 'antigravity-cli', 'settings.json'),
];
const hashConfigs = () => Object.fromEntries(CONFIGS.map((file) => [file, existsSync(file) ? createHash('sha256').update(readFileSync(file)).digest('hex') : 'missing']));

function memorySettings(): SettingsStore {
  let current = defaultSettings();
  return { get: () => current, update: async (change) => (current = change(current)) };
}

/** What each agent session was started with (its env and MCP servers), as JSON: the proxy spike looks for canaries. */
const launched: string[] = [];
function watched(adapter: AgentAdapter): AgentAdapter {
  const start = adapter.start.bind(adapter);
  adapter.start = (detection, options) => {
    launched.push(JSON.stringify({ env: options.env ?? {}, mcpServers: options.mcpServers ?? [] }));
    return start(detection, options);
  };
  return adapter;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Every process's command line (Windows), read while the agent's call is held. */
const commandLines = (): string[] =>
  execFileSync('powershell', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { $_.CommandLine }'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split(/\r?\n/)
    .filter(Boolean);

/** Files under a folder that hold any of the values. */
function filesHolding(dir: string, values: string[]): string[] {
  return listFiles(dir).filter((file) => {
    const full = join(dir, file);
    if (statSync(full).size > 50 * 1024 * 1024) return false;
    const text = readFileSync(full, 'latin1');
    return values.some((value) => text.includes(value));
  });
}

const listFiles = (dir: string, prefix = ''): string[] =>
  existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? listFiles(join(dir, entry.name), `${prefix}${entry.name}/`) : [`${prefix}${entry.name}`])) : [];

describe(`suite live (${MODE}, ${AGENT})`, () => {
  it('runs', async () => {
    const configsBefore = hashConfigs();
    const started = Date.now();
    const stored = new Map<string, string>();
    const events: EventOf<OrchestratorEvents>[] = [];
    const service = createService({
      onShutdown: () => {},
      emit: (event) => void events.push(event),
      dataDir: DATA,
      suitesDir: SUITES,
      settings: memorySettings(),
      keychain: { get: async (name) => stored.get(name) ?? null, set: async (name, value) => void stored.set(name, value), delete: async (name) => void stored.delete(name) },
      launchTerminal: async (command) => ({ started: false, command, error: 'live check' }),
      adapters: (context) => [createCodexAdapter(context('codex')), createOpenCodeAdapter(context('opencode')), createAntigravityAdapter(context('antigravity'))].map(watched),
    });
    let id = 0;
    async function call<T>(method: string, params: unknown): Promise<T> {
      const response = await service.dispatch({ type: 'request', id: ++id, method, params });
      if (!response?.ok) throw new Error(response ? response.error.message : 'no response');
      return response.result as T;
    }
    const result: Record<string, unknown> = { mode: MODE, agent: AGENT, model: MODEL[AGENT] };
    try {
      if (MODE === 'gate') {
        const folder = join(SUITES, `blog-${Date.now().toString(36)}`);
        cpSync(join(EXAMPLES, 'blog'), folder, { recursive: true });
        const suite = await call<SuiteDetail>('suites.add', { path: folder });
        await call('suites.update', { suiteId: suite.id, mode: 'auto', agentId: AGENT, models: { all: { agentId: AGENT, model: MODEL[AGENT] } } });
        const added = await call<SuiteDetail>('suites.get', { suiteId: suite.id });
        let run = await call<RunInfo>('runs.start', { suiteId: added.id, inputs: { keyword: 'release checklists', article_type: 'how-to' } });
        for (let i = 0; i < 2400 && ['running', 'queued', 'starting'].includes(run.status); i++) {
          await new Promise((resolve) => setTimeout(resolve, 1000));
          run = await call<RunInfo>('runs.get', { runId: run.id });
        }
        const bundle = join(added.folder, 'posts', 'release-checklists');
        result['run'] = {
          id: run.id, status: run.status, error: run.error, turns: run.turns, usage: run.usage,
          minutes: run.endedAt && run.startedAt ? +((run.endedAt - run.startedAt) / 60000).toFixed(2) : null,
          steps: run.steps.map((step) => `${step.id}:${step.status}${step.summary ? ` - ${step.summary.slice(0, 100)}` : ''}`),
        };
        result['bundle'] = listFiles(bundle);
        expect(run.status).toBe('completed');
        for (const part of ['request.json', '01-serp.json', '02-brief.json', '03-draft.md', 'post.md', 'meta.json', 'images/cover.jpg']) {
          expect(existsSync(join(bundle, part)), part).toBe(true);
        }
      }
      if (MODE === 'proxy') await proxySpike(call, events, stored, result);
    } finally {
      result['minutes'] = +((Date.now() - started) / 60000).toFixed(2);
      result['configsUnchanged'] = JSON.stringify(configsBefore) === JSON.stringify(hashConfigs());
      writeFileSync(RESULTS, JSON.stringify(result, null, 1));
      await service.closeAll();
    }
    expect(result['configsUnchanged']).toBe(true);
  });
});

type Call = <T>(method: string, params: unknown) => Promise<T>;

/** The proxy spike (task 3): see the header. */
async function proxySpike(call: Call, events: EventOf<OrchestratorEvents>[], stored: Map<string, string>, result: Record<string, unknown>): Promise<void> {
  const stamp = Date.now().toString(36);
  const folder = join(SUITES, `sales-${stamp}`);
  cpSync(join(EXAMPLES, 'sales'), folder, { recursive: true });
  const sinkLog = join(DATA, '..', `sink-${AGENT}-${stamp}.jsonl`);
  const sink = spawn(process.execPath, [join(folder, 'test-sink', 'sink.mjs'), sinkLog, '--tokens', 'crm=fake-crm,mail=fake-mail,calendar=fake-calendar,notes=fake-notes'], { stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    const sinkUrl = await new Promise<string>((resolve, reject) => {
      sink.stdout.on('data', (chunk: Buffer) => {
        const found = /listening (\S+)/.exec(chunk.toString());
        if (found) resolve(found[1]!);
      });
      sink.once('exit', () => reject(new Error('The sink stopped.')));
    });
    const sinkCalls = (server: string) =>
      existsSync(sinkLog)
        ? readFileSync(sinkLog, 'utf8')
            .split('\n')
            .filter(Boolean)
            .map((line) => JSON.parse(line) as { method: string; token: string | null })
            .filter((line) => line.method === 'POST' && line.token === server).length
        : 0;

    const canaries = { LIVE_CRM: `crm-canary-${randomBytes(8).toString('hex')}`, LIVE_MAIL: `mail-canary-${randomBytes(8).toString('hex')}` };
    for (const [name, value] of Object.entries({ ...canaries, LIVE_SINK: sinkUrl })) await call('keys.set', { name, value, label: null });
    const suite = await call<SuiteDetail>('suites.add', { path: folder });
    saveSetup(DATA, suite.id, { version: 1, values: {}, keys: { SINK_URL: 'LIVE_SINK', CRM_API_KEY: 'LIVE_CRM', MAIL_TOKEN: 'LIVE_MAIL' } });
    await call('suites.update', { suiteId: suite.id, mode: 'auto', agentId: AGENT, models: { all: { agentId: AGENT, model: MODEL[AGENT] } } });

    let run = await call<RunInfo>('runs.start', { suiteId: suite.id, workflow: 'draft-outreach', inputs: { contact: 'dana@acme.test', goal: 'Propose a one-warehouse pilot of the robots' } });
    const hold: Record<string, unknown> = {};
    const otherGates: string[] = [];
    const cards: string[] = [];
    let leakedOnCommandLine: string[] = [];
    for (let i = 0; i < 2400 && ['running', 'queued', 'starting', 'waiting'].includes(run.status); i++) {
      await sleep(1000);
      run = await call<RunInfo>('runs.get', { runId: run.id });
      for (const request of run.requests ?? []) {
        cards.push(`${request.type}:${request.type === 'permission' ? request.toolName : ''}`);
        if (request.type === 'permission') await call('runs.answer', { runId: run.id, requestId: request.requestId, answer: { type: 'permission', decision: 'allow' } });
        else await call('runs.stop', { runId: run.id });
      }
      const pending = run.gates.find((gate) => gate.state === 'pending');
      if (!pending) continue;
      if (pending.stepId.startsWith('mcp:mail/send_email')) {
        // Held: nothing reached the sink, and no process's command line holds a key.
        hold['gate'] = { stepId: pending.stepId, kind: pending.spec.kind, label: pending.spec.label };
        hold['mailCallsAtHold'] = sinkCalls('mail');
        const lines = commandLines();
        leakedOnCommandLine = lines.filter((line) => Object.values(canaries).some((value) => line.includes(value)));
        hold['agentCommandLines'] = lines.filter((line) => /opencode|agy|codex\.exe.*app-server|fake-mcp/i.test(line) && !/WindowsApps|\.vscode/i.test(line)).map((line) => line.slice(0, 300));
        await sleep(5000);
        hold['mailCallsAfter5s'] = sinkCalls('mail');
      } else {
        otherGates.push(`${pending.stepId}:${pending.spec.kind}`);
      }
      await call('runs.decide', { runId: run.id, stepId: pending.stepId, decision: 'approve' });
    }
    const tools = [
      ...new Set(
        events.flatMap((event) =>
          event.name === 'runs.event' && event.payload.runId === run.id && event.payload.event.type === 'agent' && event.payload.event.event.type === 'tool'
            ? [event.payload.event.event.name]
            : [],
        ),
      ),
    ];
    const leakedFiles = filesHolding(DATA, Object.values(canaries));
    result['run'] = {
      id: run.id,
      status: run.status,
      error: run.error,
      usage: run.usage,
      gates: run.gates.map((gate) => `${gate.stepId}:${gate.state}`),
      minutes: run.endedAt && run.startedAt ? +((run.endedAt - run.startedAt) / 60000).toFixed(2) : null,
    };
    // The agent's own env and MCP config: the servers' keys stay with the proxy.
    const leakedLaunches = launched.filter((options) => Object.values(canaries).some((value) => options.includes(value))).length;
    Object.assign(result, { hold, otherGates, cards, tools, mailCallsAtEnd: sinkCalls('mail'), leakedFiles, leakedOnCommandLine, sessions: launched.length, leakedLaunches, sinkLog });
    expect(run.status).toBe('completed');
    expect(hold['gate']).toBeDefined();
    expect(hold['mailCallsAtHold']).toBe(0);
    expect(hold['mailCallsAfter5s']).toBe(0);
    expect(sinkCalls('mail')).toBe(1);
    expect(leakedFiles).toEqual([]);
    expect(leakedOnCommandLine).toEqual([]);
    expect(launched.length).toBeGreaterThan(0);
    expect(leakedLaunches).toBe(0);
  } finally {
    sink.kill();
  }
}
