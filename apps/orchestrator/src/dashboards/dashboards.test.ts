import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AgentAdapter, AgentSession } from '@dashagent/agents';
import type { AgentEvent, DashboardInfo, EventOf, OrchestratorEvents, PipelineChange, PipelineDetail, RunInfo } from '@dashagent/types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Keychain } from '../keychain';
import { openCheckpoints } from '../pipelines/checkpoints';
import { saveSetup } from '../pipelines/setup';
import { createService } from '../service';
import { defaultSettings, type SettingsStore } from '../settings';
import { createBuilds, type Compiler } from './build';
import { createChanges } from './changes';

const SAMPLE = fileURLToPath(new URL('../../../../packages/pipeline/examples/sample', import.meta.url));

/** An agent that finishes every step at once. */
const quickAdapter: AgentAdapter = {
  id: 'claude',
  name: 'Fake Claude',
  detect: async () => ({ installed: true, path: 'fake', version: '1', source: 'user' as const }),
  inspect: async () => ({ auth: { state: 'signedIn', method: null, plan: null }, providers: [], usage: null, models: [] }),
  defaultTiers: () => ({ strong: 'big', standard: 'mid', fast: 'small' }),
  installScript: () => null,
  signInScript: () => null,
  async start(): Promise<AgentSession> {
    const listeners = new Set<(event: AgentEvent) => void>();
    const emit = (event: AgentEvent) => listeners.forEach((listener) => listener(event));
    return {
      agentId: 'claude',
      sessionId: null,
      onEvent(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      async prompt() {
        emit({ type: 'text', delta: 'RESULT: ok - done' });
        emit({ type: 'turnEnd', status: 'completed', error: null });
      },
      answer: async () => {},
      setMode: async () => {},
      interrupt: async () => {},
      close: async () => emit({ type: 'exit', code: 0 }),
    };
  },
};

let base: string;
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'dash-boards-'));
});
afterEach(() => {
  rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function memorySettings(): SettingsStore {
  let current = defaultSettings();
  return { get: () => current, update: async (change) => (current = change(current)) };
}

function open(keychain: Keychain = { get: async () => null, set: async () => {}, delete: async () => {} }) {
  const events: EventOf<OrchestratorEvents>[] = [];
  const service = createService({
    onShutdown: () => {},
    emit: (event) => events.push(event),
    dataDir: join(base, 'data'),
    pipelinesDir: join(base, 'pipelines'),
    settings: memorySettings(),
    keychain,
    launchTerminal: async (command) => ({ started: false, command, error: 'test' }),
    adapters: () => [quickAdapter],
  });
  let id = 0;
  async function call<T>(method: string, params: unknown): Promise<T> {
    const response = await service.dispatch({ type: 'request', id: ++id, method, params });
    if (!response?.ok) throw new Error(response ? response.error.message : 'no response');
    return response.result as T;
  }
  return { service, call, events };
}

/** A copy of the sample with extra files, added to the app. */
async function addPipeline(call: <T>(method: string, params: unknown) => Promise<T>, files: Record<string, string> = {}): Promise<PipelineDetail> {
  const source = join(base, `source-${Math.random().toString(36).slice(2, 8)}`);
  cpSync(SAMPLE, source, { recursive: true });
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(source, path)), { recursive: true });
    writeFileSync(join(source, path), text);
  }
  return call<PipelineDetail>('pipelines.add', { path: source });
}

function hashes(dir: string, root = dir, into: Record<string, string> = {}): Record<string, string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) hashes(path, root, into);
    else into[relative(root, path).replaceAll('\\', '/')] = createHash('sha256').update(readFileSync(path)).digest('hex');
  }
  return into;
}

describe('dashboards.call', () => {
  it('shapes the pipeline, passes runs through, and refuses what the pipeline does not allow', async () => {
    const { service, call } = open();
    const pipeline = await addPipeline(call, { 'scripts/hello.mjs': "console.log('hi')\n" });
    const other = await addPipeline(call);
    const dash = <T>(method: string, params: unknown = {}, pipelineId = pipeline.id) => call<T>('dashboards.call', { pipelineId, method, params });

    const shaped = await dash<Record<string, unknown>>('pipeline.get');
    expect(shaped).toMatchObject({ id: pipeline.id, name: 'Sample pipeline', keys: [], scripts: ['scripts/hello.mjs'], parameters: [] });
    expect(JSON.stringify(shaped)).not.toContain(pipeline.folder.replaceAll('\\', '\\\\'));
    expect('folder' in shaped).toBe(false);

    await expect(dash('runs.start', { inputs: { topic: 5 } })).rejects.toThrow('runs.start: Topic must be text.');
    await call('pipelines.update', { pipelineId: other.id, alwaysAsk: false });
    const theirs = await call<RunInfo>('runs.start', { pipelineId: other.id, inputs: {} });
    await expect(dash('runs.get', { runId: theirs.id })).rejects.toThrow("isn't one of this pipeline's runs");
    await expect(dash('runs.stop', { runId: theirs.id })).rejects.toThrow("isn't one of this pipeline's runs");

    const run = await dash<RunInfo>('runs.start', { inputs: {} });
    expect(run).toMatchObject({ pipelineId: pipeline.id, kind: 'pipeline', inputs: { topic: 'Green tea' } });
    expect((await dash<RunInfo>('runs.get', { runId: run.id })).id).toBe(run.id);
    await dash('runs.stop', { runId: run.id }).catch(() => {});

    await expect(dash('keys.list')).rejects.toThrow('There is no dashboard call "keys.list".');
    await expect(dash('files.open', { path: 'notes' })).rejects.toThrow('handled by the app');
    await expect(dash('parameters.save', { values: { tone: 'Bold' } })).rejects.toThrow('no parameter "tone"');
    await expect(dash('net.fetch', { url: 'http://127.0.0.1:9/x', keyHeaders: [{ header: 'X-Key', key: 'OPENAI_API_KEY' }] })).rejects.toThrow(
      "OPENAI_API_KEY isn't a key this pipeline declares",
    );
    await service.closeAll();
  }, 60_000);

  it('reads, writes, lists and deletes files inside the folder only, junctions included', async () => {
    const { service, call, events } = open();
    const pipeline = await addPipeline(call);
    const dash = <T>(method: string, params: unknown = {}) => call<T>('dashboards.call', { pipelineId: pipeline.id, method, params });

    const written = await dash<{ path: string; size: number }>('files.write', { path: 'data/sub/backlinks.json', text: '[{"id":"a"}]' });
    expect(written).toMatchObject({ path: 'data/sub/backlinks.json', size: 12 });
    expect(events.some((event) => event.name === 'dashboards.frame' && event.payload.event.type === 'changed' && event.payload.event.what === 'files')).toBe(true);
    expect(await dash('files.read', { path: 'data/sub/backlinks.json' })).toEqual({ path: 'data/sub/backlinks.json', text: '[{"id":"a"}]', truncated: false, size: 12 });
    const listed = await dash<Array<{ path: string }>>('files.list', { glob: 'data/**/*.json' });
    expect(listed.map((file) => file.path)).toEqual(['data/sub/backlinks.json']);
    expect((await dash<Array<{ path: string }>>('files.list')).map((file) => file.path)).toContain('agents/ideas.md');

    await expect(dash('files.write', { path: 'CLAUDE.md', text: 'x' })).rejects.toThrow('generates this file');
    await expect(dash('files.read', { path: '../outside.txt' })).rejects.toThrow('. or .. parts');

    // A junction inside the folder that leads out: refused for reads, writes and previews, and not walked.
    const outside = join(base, 'outside');
    mkdirSync(outside);
    writeFileSync(join(outside, 'secret.txt'), 'secret');
    symlinkSync(outside, join(pipeline.folder, 'link'), 'junction');
    await expect(dash('files.read', { path: 'link/secret.txt' })).rejects.toThrow('leads outside the pipeline folder');
    await expect(dash('files.write', { path: 'link/new.txt', text: 'x' })).rejects.toThrow('leads outside the pipeline folder');
    await expect(dash('files.delete', { path: 'link/secret.txt' })).rejects.toThrow('leads outside the pipeline folder');
    await expect(call('dashboards.filePath', { pipelineId: pipeline.id, path: 'link/secret.txt' })).rejects.toThrow('leads outside the pipeline folder');
    expect(existsSync(join(outside, 'new.txt'))).toBe(false);
    expect((await dash<Array<{ path: string }>>('files.list')).some((file) => file.path.startsWith('link/'))).toBe(false);
    rmSync(join(pipeline.folder, 'link'));

    const served = await call<{ path: string }>('dashboards.filePath', { pipelineId: pipeline.id, path: 'data/sub/backlinks.json' });
    expect(readFileSync(served.path, 'utf8')).toBe('[{"id":"a"}]');
    await dash('files.delete', { path: 'data/sub/backlinks.json' });
    expect(existsSync(join(pipeline.folder, 'data', 'sub', 'backlinks.json'))).toBe(false);
    await expect(dash('files.delete', { path: 'data' })).rejects.toThrow('only files can be deleted');
    await service.closeAll();
  }, 60_000);

  it('fetches through the app with a key header whose value never comes back', async () => {
    const seen: IncomingHttpHeaders[] = [];
    const server = createServer((request, response) => {
      seen.push(request.headers);
      if (request.url === '/moved') {
        response.writeHead(302, { location: '/echo' }).end();
        return;
      }
      // A careless API that echoes the request's headers back.
      response.writeHead(200, { 'content-type': 'application/json', 'x-echo': String(request.headers['authorization']) });
      response.end(JSON.stringify({ headers: request.headers, big: request.url === '/big' ? 'x'.repeat(6_000_000) : '' }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const secret = 'sk-fake-canary-0123456789';
    const keychain: Keychain = { get: async (name) => (name === 'STORED_SEO' ? secret : null), set: async () => {}, delete: async () => {} };
    const { service, call } = open(keychain);
    const yaml = readFileSync(join(SAMPLE, 'pipeline.yaml'), 'utf8').replace('steps:', 'keys:\n  SEO_API_KEY: { title: SEO API }\nsteps:');
    const pipeline = await addPipeline(call, { 'pipeline.yaml': yaml });
    saveSetup(join(base, 'data'), pipeline.id, { version: 1, values: {}, keys: { SEO_API_KEY: 'STORED_SEO' } });
    const dash = <T>(params: unknown) => call<T>('dashboards.call', { pipelineId: pipeline.id, method: 'net.fetch', params });

    try {
      const keyHeaders = [{ header: 'Authorization', key: 'SEO_API_KEY', format: 'Bearer {key}' }];
      const result = await dash<{ status: number; body: string; headers: Record<string, string>; truncated: boolean }>({ url: `${url}/echo`, keyHeaders });
      expect(seen.at(-1)?.['authorization']).toBe(`Bearer ${secret}`);
      expect(result.status).toBe(200);
      expect(JSON.stringify(result)).not.toContain(secret);
      expect(result.headers['x-echo']).toBe('Bearer [SEO_API_KEY]');

      // With a key in the headers, a redirect comes back instead of being followed.
      const moved = await dash<{ status: number; headers: Record<string, string> }>({ url: `${url}/moved`, keyHeaders });
      expect(moved.status).toBe(302);
      expect(moved.headers['location']).toBe('/echo');

      const big = await dash<{ body: string; truncated: boolean }>({ url: `${url}/big` });
      expect(big.truncated).toBe(true);
      expect(big.body.length).toBe(5_000_000);
    } finally {
      server.close();
      await service.closeAll();
    }
  }, 60_000);
});

describe('changes and parameters', () => {
  it('records a change, refuses an undo that clashes with the folder unchanged, then undoes it', async () => {
    const { service, call } = open();
    const yaml = `${readFileSync(join(SAMPLE, 'pipeline.yaml'), 'utf8')}parameters:\n  tone: { type: choice, title: Tone, options: [Calm, Bold], default: Calm }\n  length: { type: number, title: Length }\n`;
    const pipeline = await addPipeline(call, { 'pipeline.yaml': yaml });
    const data = join(base, 'data');
    expect(await call('pipelines.parameters', { pipelineId: pipeline.id })).toMatchObject({ values: { tone: 'Calm' } });

    // What an edit job does: edit, commit just its files, record the change.
    const before = hashes(pipeline.folder);
    const checkpoints = openCheckpoints({ dataDir: data, pipelineId: pipeline.id, folder: pipeline.folder });
    writeFileSync(join(pipeline.folder, 'preferences.md'), '---\ntone: Bold\nlength: 900\n---\nWrite boldly.\n');
    mkdirSync(join(pipeline.folder, 'dashboard'));
    writeFileSync(join(pipeline.folder, 'dashboard', 'App.tsx'), 'export default () => null;\n');
    const commit = await checkpoints.commitPaths(['preferences.md', 'dashboard'], 'Create pipeline');
    await createChanges({ dataDir: data }).record(
      pipeline.id,
      { kind: 'create', summary: 'Added the dashboard and preferences', request: null, commit: commit!, agentId: 'claude', tier: 'standard', usage: null },
      checkpoints,
    );
    expect(await call('pipelines.parameters', { pipelineId: pipeline.id })).toMatchObject({ values: { tone: 'Bold', length: 900 } });
    expect(await call('dashboards.call', { pipelineId: pipeline.id, method: 'parameters.get', params: {} })).toMatchObject({ values: { tone: 'Bold' } });
    const listed = await call<PipelineChange[]>('pipelines.changes', { pipelineId: pipeline.id });
    expect(listed).toMatchObject([
      { kind: 'create', canUndo: true, undone: false, files: [{ path: 'dashboard/App.tsx', change: 'added' }, { path: 'preferences.md', change: 'added' }] },
    ]);

    // A later edit to the same file clashes: refused, and nothing in the folder moves.
    writeFileSync(join(pipeline.folder, 'preferences.md'), '---\ntone: Calm\n---\nMy own words.\n');
    const clashing = hashes(pipeline.folder);
    await expect(call('pipelines.undoChange', { pipelineId: pipeline.id })).rejects.toThrow(/^Can't undo "Added the dashboard and preferences": .*preferences\.md changed since.*Nothing was changed\.$/);
    expect(hashes(pipeline.folder)).toEqual(clashing);

    writeFileSync(join(pipeline.folder, 'preferences.md'), '---\ntone: Bold\nlength: 900\n---\nWrite boldly.\n');
    const undone = await call<PipelineChange>('dashboards.call', { pipelineId: pipeline.id, method: 'changes.undo', params: {} });
    expect(undone).toMatchObject({ undone: true, canUndo: false });
    expect(hashes(pipeline.folder)).toEqual(before);
    expect(await call('pipelines.changes', { pipelineId: pipeline.id })).toMatchObject([{ undone: true, canUndo: false }]);
    await expect(call('pipelines.undoChange', { pipelineId: pipeline.id })).rejects.toThrow('There is no change to undo.');
    await service.closeAll();
  }, 60_000);
});

describe('dashboard builds', () => {
  it('reports none without dashboard/, and a build problem from the app', async () => {
    const { service, call } = open();
    const pipeline = await addPipeline(call);
    expect(await call<DashboardInfo>('dashboards.get', { pipelineId: pipeline.id })).toMatchObject({ status: 'none', buildId: null });
    writeFileSync(join(pipeline.folder, 'dashboard.txt'), 'not a folder');
    mkdirSync(join(pipeline.folder, 'dashboard'));
    writeFileSync(join(pipeline.folder, 'dashboard', 'App.tsx'), "import { readFileSync } from 'node:fs';\nexport default () => null;\n");
    expect(await call<DashboardInfo>('dashboards.get', { pipelineId: pipeline.id })).toMatchObject({
      status: 'failed',
      problems: [{ file: 'dashboard/App.tsx', line: 1, message: expect.stringContaining('"node:fs" can\'t be imported') }],
    });
    await service.closeAll();
  }, 60_000);

  it('caches by source, keeps the last good build, and rebuilds on a change while in use', async () => {
    const folder = join(base, 'pipeline');
    const write = (path: string, text: string) => {
      mkdirSync(dirname(join(folder, path)), { recursive: true });
      writeFileSync(join(folder, path), text);
    };
    let compiles = 0;
    const compiler: Compiler = {
      id: 'fake',
      async compile({ files }) {
        compiles += 1;
        const app = files.find((file) => file.path === 'dashboard/App.tsx')!.text;
        if (app.includes('BROKEN')) return { ok: false, script: null, problems: [{ file: 'dashboard/App.tsx', line: 2, message: 'Unexpected token' }], warnings: [] };
        return { ok: true, script: `/* built */ ${app}`, problems: [], warnings: [] };
      },
    };
    const emitted: DashboardInfo[] = [];
    const builds = createBuilds({ dataDir: join(base, 'data'), emit: (info) => emitted.push(info), compiler, classes: new Set(['stack']), debounceMs: 50 });

    write('dashboard/App.tsx', "import { Page } from '@dashagent/dashboard';\nimport { Chart } from './parts/Chart';\nexport default () => <div className=\"stack fancy\" />;\n");
    write('dashboard/parts/Chart.tsx', "import React from 'react';\nexport const Chart = () => null;\n");
    const ready = await builds.get('pipe0001', folder);
    expect(ready).toMatchObject({ status: 'ready', problems: [], warnings: [{ file: 'dashboard/App.tsx', line: 3, message: expect.stringContaining('fancy') }] });
    const first = await builds.bundle('pipe0001', folder);
    expect(first.script).toContain('/* built */');
    expect(compiles).toBe(1);

    // A broken edit while in use: rebuilt by the watcher, failed, and the last good build still serves.
    write('dashboard/App.tsx', 'export default () => null;\nBROKEN\n');
    for (let i = 0; i < 100 && !emitted.some((info) => info.status === 'failed'); i++) await new Promise((resolve) => setTimeout(resolve, 50));
    const failed = await builds.get('pipe0001', folder);
    expect(failed).toMatchObject({ status: 'failed', buildId: first.buildId, problems: [{ line: 2, message: 'Unexpected token' }] });
    expect((await builds.bundle('pipe0001', folder)).buildId).toBe(first.buildId);

    // Going back to the first sources is a cache hit: no compile, from a fresh start too.
    write('dashboard/App.tsx', "import { Page } from '@dashagent/dashboard';\nimport { Chart } from './parts/Chart';\nexport default () => <div className=\"stack fancy\" />;\n");
    await builds.closeAll();
    const again = createBuilds({ dataDir: join(base, 'data'), emit: () => {}, compiler, debounceMs: 50 });
    const before = compiles;
    expect(await again.get('pipe0001', folder)).toMatchObject({ status: 'ready', buildId: first.buildId });
    expect(compiles).toBe(before);

    // An import from outside dashboard/ never reaches the compiler.
    write('dashboard/App.tsx', "import secrets from '../agents/ideas.md';\nexport default () => null;\n");
    await again.refresh('pipe0001');
    expect(await again.get('pipe0001', folder)).toMatchObject({ status: 'failed', problems: [{ line: 1, message: expect.stringContaining('leads outside dashboard/') }] });
    expect(compiles).toBe(before);

    rmSync(join(folder, 'dashboard'), { recursive: true });
    await again.refresh('pipe0001');
    expect(await again.get('pipe0001', folder)).toMatchObject({ status: 'none', buildId: null });
    await again.closeAll();
  }, 60_000);
});
