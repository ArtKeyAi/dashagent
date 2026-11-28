import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AgentAdapter, AgentSession, McpLaunch, SessionOptions } from '@dashagent/agents';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { AgentEvent, PipelineDetail, RequestAnswer, RunInfo } from '@dashagent/types';
import { exec } from 'dugite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Keychain } from '../keychain';
import { checkpointsGitDir, gitEnvironment } from '../pipelines/checkpoints';
import { appWritesSince } from '../pipelines/edit/app-writes';
import { saveSetup } from '../pipelines/setup';
import { createService } from '../service';
import { defaultSettings, type SettingsStore } from '../settings';

const SAMPLE = fileURLToPath(new URL('../../../../packages/pipeline/examples/sample', import.meta.url));
const SAMPLE_COORDINATOR = fileURLToPath(new URL('../../../../packages/pipeline/examples/sample-coordinator', import.meta.url));

type Script = {
  prompts: string[];
  hang: Set<string>;
  ask?: Set<string>;
  coordinator?: (call: (name: string, args: object) => Promise<string>) => Promise<void>;
  /** Each session's options and prompt, when the test wants them. */
  sessions?: Array<{ options: SessionOptions; text: string }>;
};

/** Calls the coordinator's bridge tools over MCP, as an agent would. */
async function bridgeClient(launch: McpLaunch) {
  if (launch.type !== 'http') throw new Error('Expected the http bridge.');
  const client = new Client({ name: 'fake-coordinator', version: '0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(launch.url), { requestInit: { headers: launch.headers } }));
  return {
    call: async (name: string, args: object) => {
      const result = (await client.callTool({ name, arguments: args as Record<string, unknown> })) as { content: Array<{ text: string }> };
      return result.content[0]?.text ?? '';
    },
    close: () => client.close(),
  };
}

/**
 * A scripted agent: it reads the step id from the prompt, writes the files the prompt asks for,
 * and ends with a RESULT line. A step named in `hang` waits until it's stopped.
 */
function fakeAdapter(script: Script): AgentAdapter {
  return {
    id: 'claude',
    name: 'Fake Claude',
    detect: async () => ({ installed: true, path: 'fake', version: '1', source: 'user' as const }),
    inspect: async () => ({ auth: { state: 'signedIn', method: null, plan: null }, providers: [], usage: null, models: [] }),
    defaultTiers: () => ({ strong: 'big', standard: 'mid', fast: 'small' }),
    installScript: () => null,
    signInScript: () => null,
    async start(_detection, options): Promise<AgentSession> {
      const listeners = new Set<(event: AgentEvent) => void>();
      const emit = (event: AgentEvent) => listeners.forEach((listener) => listener(event));
      let endTurn: (() => void) | null = null;
      let answered: ((answer: RequestAnswer) => void) | null = null;
      let closed = false;
      const finish = (status: 'completed' | 'interrupted') => {
        emit({ type: 'turnEnd', status, error: null });
        endTurn?.();
        endTurn = null;
      };
      return {
        agentId: 'claude',
        sessionId: null,
        onEvent(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        prompt(text) {
          script.sessions?.push({ options, text });
          emit({ type: 'started', sessionId: null, model: options.model });
          const bridge = options.mcpServers?.[0];
          if (bridge && script.coordinator) {
            const coordinator = script.coordinator;
            return (async () => {
              const client = await bridgeClient(bridge);
              await coordinator(client.call);
              await client.close();
              emit({ type: 'text', delta: 'RESULT: ok - all three steps ran' });
              finish('completed');
            })();
          }
          const stepId = /(?:step \d+ of \d+, |the step )"([^"]+)"/.exec(text)?.[1] ?? '?';
          script.prompts.push(stepId);
          return new Promise<void>((resolve) => {
            endTurn = resolve;
            if (script.hang.delete(stepId)) return;
            void (async () => {
              if (script.ask?.delete(stepId)) {
                const reply = new Promise<RequestAnswer>((done) => (answered = done));
                emit({ type: 'permission', requestId: 'r1', toolName: 'Write', kind: 'edit', title: 'Write the ideas', detail: null, paths: [] });
                if ((await reply).type !== 'permission') return;
              }
              const files = /Write these files: (.+)\.\n/.exec(text)?.[1]?.split(', ') ?? [];
              for (const file of files) {
                mkdirSync(dirname(join(options.cwd, file)), { recursive: true });
                writeFileSync(join(options.cwd, file), `${stepId}\n`);
              }
              emit({ type: 'text', delta: `Done.\nRESULT: ok - wrote ${files.join(', ')}` });
              emit({ type: 'usage', inputTokens: 100, outputTokens: 10, costUsd: 0.01 });
              finish('completed');
            })();
          });
        },
        answer: async (_requestId, answer) => answered?.(answer),
        setMode: async () => {},
        interrupt: async () => {
          if (endTurn) finish('interrupted');
        },
        close: async () => {
          if (closed) return;
          closed = true;
          if (endTurn) finish('interrupted');
          emit({ type: 'exit', code: 0 });
        },
      };
    },
  };
}

function memorySettings(): SettingsStore {
  let current = defaultSettings();
  return { get: () => current, update: async (change) => (current = change(current)) };
}

let base: string;
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'dash-runs-'));
});
afterEach(() => {
  rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const noKeys: Keychain = { get: async () => null, set: async () => {}, delete: async () => {} };

function open(script: Script, keychain = noKeys) {
  const service = createService({
    onShutdown: () => {},
    emit: () => {},
    dataDir: join(base, 'data'),
    pipelinesDir: join(base, 'pipelines'),
    settings: memorySettings(),
    keychain,
    launchTerminal: async (command) => ({ started: false, command, error: 'test' }),
    adapters: () => [fakeAdapter(script)],
  });
  let id = 0;
  async function call<T>(method: string, params: unknown): Promise<T> {
    const response = await service.dispatch({ type: 'request', id: ++id, method, params });
    if (!response?.ok) throw new Error(response ? response.error.message : 'no response');
    return response.result as T;
  }
  async function until(runId: string, check: (run: RunInfo) => boolean): Promise<RunInfo> {
    for (let i = 0; i < 500; i++) {
      const run = await call<RunInfo>('runs.get', { runId });
      if (check(run)) return run;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`Run ${runId} never got there.`);
  }
  return { service, call, until };
}

function hashes(dir: string, root = dir, into: Record<string, string> = {}): Record<string, string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) hashes(path, root, into);
    else into[relative(root, path).replaceAll('\\', '/')] = createHash('sha256').update(readFileSync(path)).digest('hex');
  }
  return into;
}

describe('runs, steps mode', () => {
  it('waits at the gate across a restart, finishes after approval, lists outputs, and undoes', async () => {
    const script = { prompts: [] as string[], hang: new Set<string>() };
    const first = open(script);
    const pipeline = await first.call<PipelineDetail>('pipelines.add', { path: SAMPLE });
    expect(existsSync(join(pipeline.folder, '.git'))).toBe(false);
    const before = hashes(pipeline.folder);

    const started = await first.call<RunInfo>('runs.start', { pipelineId: pipeline.id, inputs: { topic: 'Tea' } });
    const waiting = await first.until(started.id, (run) => run.status === 'waiting');
    expect(waiting.steps.map((step) => step.status)).toEqual(['done', 'done', 'waiting']);
    expect(script.prompts).toEqual(['ideas', 'draft']);
    await first.service.closeAll();

    // A restart: a fresh service on the same data folder.
    const second = open(script);
    await second.call('agents.list', {}); // the app scans its agents at startup
    const reopened = await second.call<RunInfo>('runs.get', { runId: started.id });
    expect(reopened.status).toBe('waiting');
    expect(reopened.gates[0]).toMatchObject({ stepId: 'publish', state: 'pending', spec: { cost: { amount: 0.1, currency: 'USD' } } });
    expect(reopened.gates[0]?.estimate?.basis).toBe('similarSteps');

    await second.call('runs.decide', { runId: started.id, stepId: 'publish', decision: 'approve' });
    const done = await second.until(started.id, (run) => run.canUndo);
    expect(done.status).toBe('completed');
    expect(script.prompts).toEqual(['ideas', 'draft', 'publish']);
    expect(done.outputs.map(({ path, change, declared, exists }) => ({ path, change, declared, exists }))).toEqual([
      { path: 'notes/ideas.md', change: 'added', declared: true, exists: true },
      { path: 'notes/draft.md', change: 'added', declared: true, exists: true },
      { path: 'notes/published.md', change: 'added', declared: true, exists: true },
    ]);
    expect(done.usage).toMatchObject({ inputTokens: 300, outputTokens: 30 });

    const undone = await second.call<RunInfo>('runs.undo', { pipelineId: pipeline.id });
    expect(undone.status).toBe('undone');
    expect(hashes(pipeline.folder)).toEqual(before);
    await second.service.closeAll();
  }, 60_000);

  it('stops mid-step, then resume reruns only that step, with one commit for the run', async () => {
    const script = { prompts: [] as string[], hang: new Set(['draft']) };
    const { service, call, until } = open(script);
    const pipeline = await call<PipelineDetail>('pipelines.add', { path: SAMPLE });
    await call('pipelines.update', { pipelineId: pipeline.id, alwaysAsk: false });

    const started = await call<RunInfo>('runs.start', { pipelineId: pipeline.id, inputs: {} });
    await until(started.id, (run) => run.steps[1]?.status === 'running');
    const stopped = await call<RunInfo>('runs.stop', { runId: started.id });
    expect(stopped.status).toBe('stopped');
    expect(stopped.canResume).toBe(true);
    const steps = join(base, 'data', 'runs', pipeline.id, started.id, 'steps');
    expect(readdirSync(steps).sort()).toEqual(['ideas.json']);

    await call('runs.resume', { runId: started.id });
    const done = await until(started.id, (run) => run.canUndo);
    expect(done.status).toBe('completed');
    expect(script.prompts).toEqual(['ideas', 'draft', 'draft', 'publish']);

    const log = await exec(
      [`--git-dir=${checkpointsGitDir(join(base, 'data'), pipeline.id)}`, 'log', '--format=%s'],
      pipeline.folder,
      { env: gitEnvironment(join(base, 'data')) },
    );
    expect(log.stdout.trim().split('\n')).toEqual(['Run 1', 'Start']);
    await service.closeAll();
  }, 60_000);

  it('runs a coordinator through run_step and ask_approval', async () => {
    const seen: string[] = [];
    const script: Script = { prompts: [], hang: new Set() };
    const { service, call, until } = open(script);
    script.coordinator = async (tool) => {
      seen.push(await tool('run_step', { agent: 'ideas' }));
      seen.push(await tool('run_step', { agent: 'draft' }));
      seen.push(await tool('ask_approval', { title: 'Publish the note', kind: 'publish', cost: { amount: 0.1, currency: 'USD' } }));
      seen.push(await tool('run_step', { agent: 'publish' }));
      seen.push(await tool('run_step', { agent: 'ideas' }));
    };
    const pipeline = await call<PipelineDetail>('pipelines.add', { path: SAMPLE_COORDINATOR });
    expect(pipeline.settings.runner).toBe('coordinator');

    const started = await call<RunInfo>('runs.start', { pipelineId: pipeline.id, inputs: { request: 'Tea' } });
    const waiting = await until(started.id, (run) => run.status === 'waiting');
    expect(waiting.gates).toMatchObject([{ stepId: 'approval-1', state: 'pending', spec: { kind: 'publish', label: 'Publish the note' } }]);
    await call('runs.decide', { runId: started.id, stepId: 'approval-1', decision: 'approve' });

    const done = await until(started.id, (run) => run.canUndo);
    expect(done.status).toBe('completed');
    expect(done.steps.map((step) => [step.id, step.status])).toEqual([['ideas', 'done'], ['draft', 'done'], ['publish', 'done']]);
    // The second run_step for ideas returned the saved result instead of running it again.
    expect(script.prompts).toEqual(['ideas', 'draft', 'publish']);
    expect(JSON.parse(seen[2] ?? '{}')).toMatchObject({ status: 'approved' });
    expect(JSON.parse(seen[4] ?? '{}')).toMatchObject({ status: 'ok', stepId: 'ideas' });
    await service.closeAll();
  }, 60_000);

  it("shows a step's permission request on the run and passes the answer back", async () => {
    const script: Script = { prompts: [], hang: new Set(), ask: new Set(['ideas']) };
    const { service, call, until } = open(script);
    const pipeline = await call<PipelineDetail>('pipelines.add', { path: SAMPLE });
    await call('pipelines.update', { pipelineId: pipeline.id, alwaysAsk: false });
    const started = await call<RunInfo>('runs.start', { pipelineId: pipeline.id, inputs: {} });

    const asking = await until(started.id, (run) => run.requests.length > 0);
    expect(asking.status).toBe('waiting');
    expect(asking.steps[0]).toMatchObject({ id: 'ideas', status: 'waiting' });
    // Our id, not the agent's: agents reuse theirs across steps (Codex numbers each session's from 0).
    expect(asking.requests).toMatchObject([{ type: 'permission', stepId: 'ideas', title: 'Write the ideas' }]);
    const requestId = asking.requests[0]!.requestId;
    expect(requestId).toMatch(/^ideas:/);

    await call('runs.answer', { runId: started.id, requestId, answer: { type: 'permission', decision: 'allow' } });
    const done = await until(started.id, (run) => run.canUndo);
    expect(done.status).toBe('completed');
    expect(done.requests).toEqual([]);
    await service.closeAll();
  }, 60_000);

  it("refuses to start until the setup is done, then gives the step its keys, MCP servers, hooks, bin/, skills and setup", async () => {
    const source = join(base, 'source');
    const write = (path: string, text: string) => {
      mkdirSync(dirname(join(source, path)), { recursive: true });
      writeFileSync(join(source, path), text);
    };
    write('pipeline.yaml', ['name: Pass-through', 'keys:', '  CANARY_KEY: { title: Canary }', 'setup:', '  brand: { type: text, title: Brand name, required: true }', 'steps:', '  - agent: check', ''].join('\n'));
    write('agents/check.md', '---\ndescription: Checks what it got.\n---\nCheck.\n');
    write('skills/tone/SKILL.md', '---\ndescription: How to sound.\n---\nBe calm.\n');
    write('.mcp.json', JSON.stringify({ mcpServers: { echo: { command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/echo.mjs'], env: { TOKEN: '${CANARY_KEY}' } } } }));
    write('bin/hello', '#!/bin/sh\necho hello\n');
    write('hooks/hooks.json', JSON.stringify({ hooks: { PostToolUse: [{ matcher: 'Write', hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/hooks/mark.js"', timeout: 30 }] }] } }));

    const values = new Map<string, string>();
    const keychain: Keychain = { get: async (name) => values.get(name) ?? null, set: async (name, value) => void values.set(name, value), delete: async (name) => void values.delete(name) };
    const script: Script = { prompts: [], hang: new Set(), sessions: [] };
    const { service, call, until } = open(script, keychain);
    const pipeline = await call<PipelineDetail>('pipelines.add', { path: source });

    await expect(call('runs.start', { pipelineId: pipeline.id, inputs: {} })).rejects.toThrow(
      'Connect what this pipeline needs first: CANARY_KEY (key, not linked), Brand name (setup field, not filled in).',
    );

    await call('keys.set', { name: 'TEST_CANARY', value: 'canary-value-1234', label: null });
    saveSetup(join(base, 'data'), pipeline.id, { version: 1, values: { brand: 'Acme' }, keys: { CANARY_KEY: 'TEST_CANARY' } });
    const started = await call<RunInfo>('runs.start', { pipelineId: pipeline.id, inputs: {} });
    const done = await until(started.id, (run) => run.canUndo);
    expect(done.status).toBe('completed');

    const { options, text } = script.sessions![0]!;
    expect(options.env?.['CANARY_KEY']).toBe('canary-value-1234');
    expect(options.env?.['PATH']?.startsWith(join(pipeline.folder, 'bin'))).toBe(true);
    expect(options.mcpServers).toEqual([
      { name: 'echo', type: 'stdio', command: 'node', args: [`${pipeline.folder}/echo.mjs`], env: { TOKEN: 'canary-value-1234' } },
    ]);
    const root = pipeline.folder.replaceAll('\\', '/');
    expect(options.hooks).toEqual({ PostToolUse: [{ matcher: 'Write', hooks: [{ type: 'command', command: `node "${root}/hooks/mark.js"`, timeout: 30 }] }] });
    expect(options.env?.['CLAUDE_PLUGIN_ROOT']).toBe(root);
    expect(text).toContain('- tone: How to sound. (skills/tone/SKILL.md)');
    expect(text).toContain('## Setup\n\n- Brand name: Acme');
    // The value lives only in the agent's environment: no file in app data holds it.
    for (const file of Object.keys(hashes(join(base, 'data')))) {
      expect(readFileSync(join(base, 'data', file), 'utf8').includes('canary-value-1234'), file).toBe(false);
    }
    await service.closeAll();
  }, 60_000);
});

describe('one-step runs (M5)', () => {
  function source(files: Record<string, string>): string {
    const dir = join(base, 'source');
    for (const [path, text] of Object.entries({ ...readSample(), ...files })) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
    return dir;
  }
  function readSample(): Record<string, string> {
    const files: Record<string, string> = {};
    for (const [path] of Object.entries(hashes(SAMPLE))) files[path] = readFileSync(join(SAMPLE, path), 'utf8');
    return files;
  }

  it('runs a Node script with the keys and bin/ on PATH, logs it, and keeps it as a run you can undo', async () => {
    const report = [
      "import { mkdirSync, writeFileSync } from 'node:fs';",
      "mkdirSync('data', { recursive: true });",
      "const seen = { key: process.env.CANARY_KEY === 'canary-value-1234', bin: (process.env.PATH ?? '').split(process.platform === 'win32' ? ';' : ':')[0].endsWith('bin'), args: process.argv.slice(2) };",
      "writeFileSync('data/report.json', JSON.stringify(seen));",
      "console.error('a warning');",
      "console.log('checked 3 links');",
      "console.log('all good: ' + process.argv.slice(2).join(' '));",
      '',
    ].join('\n');
    const yaml = readFileSync(join(SAMPLE, 'pipeline.yaml'), 'utf8').replace('steps:', 'keys:\n  CANARY_KEY: { title: Canary }\nsteps:');
    const values = new Map<string, string>([['TEST_CANARY', 'canary-value-1234']]);
    const keychain: Keychain = { get: async (name) => values.get(name) ?? null, set: async () => {}, delete: async () => {} };
    const { service, call, until } = open({ prompts: [], hang: new Set() }, keychain);
    const pipeline = await call<PipelineDetail>('pipelines.add', {
      path: source({ 'pipeline.yaml': yaml, 'scripts/report.mjs': report, 'bin/tool.txt': 'x', 'scripts/wait.mjs': "import { writeFileSync } from 'node:fs';\nwriteFileSync('pid.txt', String(process.pid));\nsetInterval(() => {}, 1000);\n" }),
    });
    await call('keys.set', { name: 'TEST_CANARY', value: 'canary-value-1234', label: null });
    saveSetup(join(base, 'data'), pipeline.id, { version: 1, values: {}, keys: { CANARY_KEY: 'TEST_CANARY' } });
    // In Manual and Accept edits a script asks first (M5b D6); Auto runs it.
    await call('pipelines.update', { pipelineId: pipeline.id, mode: 'auto' });

    await expect(call('runs.script', { pipelineId: pipeline.id, path: 'agents/ideas.md' })).rejects.toThrow("isn't under scripts/ or bin/");
    await expect(call('runs.script', { pipelineId: pipeline.id, path: 'scripts/../agents/ideas.md' })).rejects.toThrow('. or .. parts');

    const started = await call<RunInfo>('runs.script', { pipelineId: pipeline.id, path: 'scripts/report.mjs', args: ['--fast', 'a b'] });
    expect(started).toMatchObject({ kind: 'script', steps: [{ id: 'script', title: 'scripts/report.mjs' }] });
    const done = await until(started.id, (run) => run.canUndo);
    expect(done.status, done.error ?? '').toBe('completed');
    expect(done.steps[0]).toMatchObject({ status: 'done', summary: 'all good: --fast a b' });
    expect(done.outputs).toMatchObject([{ path: 'data/report.json', change: 'added', declared: false }]);
    expect(JSON.parse(readFileSync(join(pipeline.folder, 'data', 'report.json'), 'utf8'))).toEqual({ key: true, bin: true, args: ['--fast', 'a b'] });
    const log = readFileSync(join(base, 'data', 'runs', pipeline.id, started.id, 'script.log'), 'utf8');
    expect(log).toContain('checked 3 links');
    expect(log).toContain('a warning');

    await call('runs.undo', { pipelineId: pipeline.id });
    expect(existsSync(join(pipeline.folder, 'data', 'report.json'))).toBe(false);

    // Stop ends the script's process.
    const waiting = await call<RunInfo>('runs.script', { pipelineId: pipeline.id, path: 'scripts/wait.mjs' });
    for (let i = 0; i < 250 && !existsSync(join(pipeline.folder, 'pid.txt')); i++) await new Promise((resolve) => setTimeout(resolve, 20));
    const pid = Number(readFileSync(join(pipeline.folder, 'pid.txt'), 'utf8'));
    const stopped = await call<RunInfo>('runs.stop', { runId: waiting.id });
    expect(stopped.status).toBe('stopped');
    let alive = true;
    for (let i = 0; i < 100 && alive; i++) {
      try {
        process.kill(pid, 0);
        await new Promise((resolve) => setTimeout(resolve, 50));
      } catch {
        alive = false;
      }
    }
    expect(alive).toBe(false);
    await service.closeAll();
  }, 60_000);

  it("notes a script's writes to the pipeline's own files, and its undo's, so a chat turn's sweep leaves them alone", async () => {
    const { service, call, until } = open({ prompts: [], hang: new Set() });
    const pipeline = await call<PipelineDetail>('pipelines.add', {
      path: source({ 'scripts/seen.mjs': "import { mkdirSync, writeFileSync } from 'node:fs';\nmkdirSync('bin', { recursive: true });\nwriteFileSync('bin/seen.txt', 'seen');\n" }),
    });
    await call('pipelines.update', { pipelineId: pipeline.id, mode: 'auto' });
    const ranAt = Date.now();
    const run = await call<RunInfo>('runs.script', { pipelineId: pipeline.id, path: 'scripts/seen.mjs' });
    await until(run.id, (info) => info.canUndo);
    expect(appWritesSince(pipeline.id, ranAt)).toEqual(new Set(['bin/seen.txt']));
    const undoneAt = Date.now() + 1;
    await new Promise((resolve) => setTimeout(resolve, 2));
    await call('runs.undo', { pipelineId: pipeline.id });
    expect(existsSync(join(pipeline.folder, 'bin', 'seen.txt'))).toBe(false);
    expect(appWritesSince(pipeline.id, undoneAt)).toEqual(new Set(['bin/seen.txt']));
    await service.closeAll();
  }, 60_000);

  it('runs a task on the pipeline agent with the whole context and the tier asked for', async () => {
    const script: Script = { prompts: [], hang: new Set(), sessions: [] };
    const { service, call, until } = open(script);
    const pipeline = await call<PipelineDetail>('pipelines.add', {
      path: source({ 'rules.md': '- Keep notes under 100 words.\n', 'preferences.md': '---\n---\nFriendly tone.\n' }),
    });
    const started = await call<RunInfo>('runs.task', { pipelineId: pipeline.id, title: 'Find topics', prompt: 'List three topics.', tier: 'fast' });
    const done = await until(started.id, (run) => run.canUndo);
    expect(done).toMatchObject({ kind: 'task', status: 'completed', gates: [], steps: [{ id: 'task', title: 'Find topics', status: 'done' }] });
    const { options, text } = script.sessions![0]!;
    expect(options.model).toBe('small');
    expect(options.persist).toBe(false);
    expect(text).toContain('## Pipeline rules');
    expect(text).toContain('- Keep notes under 100 words.');
    expect(text).toContain('Friendly tone.');
    expect(text).toContain('## Your task: Find topics\n\nList three topics.');
    // The pipeline's steps never ran.
    expect(script.prompts).toEqual(['?']);
    await service.closeAll();
  }, 60_000);
});
