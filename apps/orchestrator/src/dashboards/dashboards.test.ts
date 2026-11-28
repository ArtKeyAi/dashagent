import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AgentAdapter, AgentSession } from '@dashagent/agents';
import { loadPipeline } from '@dashagent/pipeline';
import type { AgentEvent, DashboardInfo, EventOf, OrchestratorEvents, PipelineChange, PipelineDetail, RunInfo } from '@dashagent/types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { recordChange } from '../changes';
import type { Keychain } from '../keychain';
import { openCheckpoints } from '../pipelines/checkpoints';
import { saveSetup } from '../pipelines/setup';
import { createService } from '../service';
import { defaultSettings, type SettingsStore } from '../settings';
import { buildDashboard, createBuilds, type Compiler } from './build';
import { isLocalAddress } from './net';
import { scrub } from './secrets';

const SAMPLE = fileURLToPath(new URL('../../../../packages/pipeline/examples/sample', import.meta.url));
const SEO = fileURLToPath(new URL('../../../../packages/pipeline/examples/seo', import.meta.url));
const CLASSES = fileURLToPath(new URL('../../../../packages/dashboard/dist/classes.json', import.meta.url));
const HOSTILE = fileURLToPath(new URL('../../../../packages/dashboard/fixtures/hostile', import.meta.url));

/** An agent that finishes every step at once. */
const quickAdapter: AgentAdapter = {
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
    return {
      agentId: 'claude',
      sessionId: null,
      onEvent(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      async prompt(text) {
        for (const file of /Write these files: (.+)\.\n/.exec(text)?.[1]?.split(', ') ?? []) {
          mkdirSync(dirname(join(options.cwd, file)), { recursive: true });
          writeFileSync(join(options.cwd, file), 'done\n');
        }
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

/** Reads until `done` holds, for about 5 s. */
async function waitFor<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
  let value = await read();
  for (let i = 0; i < 250 && !done(value); i++) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    value = await read();
  }
  return value;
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
    expect(run).toMatchObject({ pipelineId: pipeline.id, kind: 'pipeline', inputs: { topic: 'Green tea' }, startedBy: 'dashboard' });
    // The sample's gate is a publish gate: a dashboard can't decide it (M5b D11), only open the app's sheet on it.
    const waiting = await waitFor(() => dash<RunInfo>('runs.get', { runId: run.id }), (item) => item.status === 'waiting');
    expect(waiting.gates).toMatchObject([{ stepId: 'publish', state: 'pending' }]);
    for (const decision of ['approve', 'reject']) {
      await expect(dash('runs.decide', { runId: run.id, stepId: 'publish', decision })).rejects.toThrow(
        "runs.decide: a publish gate can't be decided from a dashboard. Approve this in the app's approval sheet.",
      );
    }
    expect(await dash('approvals.show', { runId: run.id, stepId: 'publish' })).toEqual({});
    await expect(dash('approvals.show', { runId: run.id, stepId: 'draft' })).rejects.toThrow("isn't waiting for approval");
    expect((await dash<RunInfo>('runs.get', { runId: run.id })).gates).toMatchObject([{ state: 'pending' }]);
    await call('runs.stop', { runId: run.id }).catch(() => {});

    // An approval gate a dashboard still decides, recorded as the dashboard's (M5 decision 5).
    const approvalYaml = readFileSync(join(SAMPLE, 'pipeline.yaml'), 'utf8').replace('kind: publish', 'kind: approval');
    const reviewed = await addPipeline(call, { 'pipeline.yaml': approvalYaml });
    const review = await call<RunInfo>('dashboards.call', { pipelineId: reviewed.id, method: 'runs.start', params: { inputs: {} } });
    await waitFor(() => call<RunInfo>('runs.get', { runId: review.id }), (item) => item.status === 'waiting');
    const decided = await call<RunInfo>('dashboards.call', { pipelineId: reviewed.id, method: 'runs.decide', params: { runId: review.id, stepId: 'publish', decision: 'approve' } });
    expect(decided.gates).toMatchObject([{ stepId: 'publish', state: 'approved', byDashboard: true }]);
    await call('runs.stop', { runId: review.id }).catch(() => {});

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
    expect(await dash('files.read', { path: 'data/sub/backlinks.json', maxBytes: 5 })).toEqual({ path: 'data/sub/backlinks.json', text: '[{"id', truncated: true, size: 12 });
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
      if (request.url === '/to-local') {
        response.writeHead(302, { location: `http://localhost:${(server.address() as AddressInfo).port}/echo` }).end();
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
    const port = (server.address() as AddressInfo).port;
    const yaml = readFileSync(join(SAMPLE, 'pipeline.yaml'), 'utf8').replace('steps:', `keys:\n  SEO_API_KEY: { title: SEO API }\ndomains: ['127.0.0.1:${port}']\nsteps:`);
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

      // Keys go only to the declared host: the same server under another name is refused, before any request.
      const requests = seen.length;
      await expect(dash({ url: `http://localhost:${port}/echo`, keyHeaders })).rejects.toThrow('Declare it under domains:');
      expect(seen.length).toBe(requests);

      // Without keys, any host on the internet; never this computer or the LAN unless declared, redirects included.
      await expect(dash({ url: `http://localhost:${port}/echo` })).rejects.toThrow('local network');
      const before = seen.length;
      await expect(dash({ url: `${url}/to-local` })).rejects.toThrow(`localhost:${port} is on this computer or its local network`);
      expect(seen.length).toBe(before + 1);
      const followed = await dash<{ status: number }>({ url: `${url}/moved` });
      expect(followed.status).toBe(200);

      const big = await dash<{ body: string; truncated: boolean }>({ url: `${url}/big` });
      expect(big.truncated).toBe(true);
      expect(big.body.length).toBe(5_000_000);
    } finally {
      server.close();
      await service.closeAll();
    }
  }, 60_000);
});

describe('dashboards.call in M5b', () => {
  it('never sends a reserved key, and sends none to a domain added since the user confirmed (D8, D10)', async () => {
    const seen: IncomingHttpHeaders[] = [];
    const server = createServer((request, response) => {
      seen.push(request.headers);
      response.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    const secret = 'sk-fake-sink-canary-0123456789';
    const keychain: Keychain = { get: async () => secret, set: async () => {}, delete: async () => {} };
    const { service, call, events } = open(keychain);
    const yaml = readFileSync(join(SAMPLE, 'pipeline.yaml'), 'utf8')
      .replace('steps:', `keys:\n  SINK_TOKEN: { title: Sink }\n  OPEN_KEY: { title: Open }\nscripts:\n  send: { run: scripts/send.mjs, gate: { kind: send }, keys: [SINK_TOKEN] }\ndomains: ['127.0.0.1:${port}']\nsteps:`);
    const pipeline = await addPipeline(call, { 'pipeline.yaml': yaml, 'scripts/send.mjs': "console.log('sent');\n" });
    saveSetup(join(base, 'data'), pipeline.id, { version: 1, values: {}, keys: { SINK_TOKEN: 'STORED', OPEN_KEY: 'STORED' } });
    const dash = <T>(params: unknown) => call<T>('dashboards.call', { pipelineId: pipeline.id, method: 'net.fetch', params });
    const url = `http://127.0.0.1:${port}/x`;
    try {
      await expect(dash({ url, keyHeaders: [{ header: 'Authorization', key: 'SINK_TOKEN' }] })).rejects.toThrow(
        'SINK_TOKEN is reserved for the script send; it never reaches a dashboard.',
      );
      expect(seen).toHaveLength(0);
      expect(await dash<{ status: number }>({ url, keyHeaders: [{ header: 'X-Key', key: 'OPEN_KEY' }] })).toMatchObject({ status: 200 });
      expect(seen.at(-1)?.['x-key']).toBe(secret);

      // A dashboard adds its own host (here: localhost) to domains: it's fetched without keys until the user confirms.
      const before = readFileSync(join(pipeline.folder, 'pipeline.yaml'), 'utf8');
      const eventsBefore = events.length;
      await call('dashboards.call', { pipelineId: pipeline.id, method: 'files.write', params: { path: 'pipeline.yaml', text: before.replace(`domains: ['127.0.0.1:${port}']`, `domains: ['127.0.0.1:${port}', 'localhost:${port}']`) } });
      // The app hears of it, so its "Safety settings changed" card shows without waiting for another change.
      const changed = await waitFor(async () => events.slice(eventsBefore), (list) => list.some((event) => event.name === 'pipelines.changed'));
      expect(changed.some((event) => event.name === 'pipelines.changed')).toBe(true);
      const added = `http://localhost:${port}/y`;
      const requests = seen.length;
      await expect(dash({ url: added, keyHeaders: [{ header: 'X-Key', key: 'OPEN_KEY' }] })).rejects.toThrow(`localhost:${port} isn't confirmed yet; confirm it in the app first.`);
      expect(seen.length).toBe(requests);
      expect(await dash<{ status: number }>({ url: added })).toMatchObject({ status: 200 });
      expect(seen.at(-1)?.['x-key']).toBeUndefined();
      await call('pipelines.confirmSafety', { pipelineId: pipeline.id });
      expect(await dash<{ status: number }>({ url: added, keyHeaders: [{ header: 'X-Key', key: 'OPEN_KEY' }] })).toMatchObject({ status: 200 });
    } finally {
      server.close();
      await service.closeAll();
    }
  }, 60_000);

  it('runs a workflow and tasks with subagents as the dashboard, and reads and writes records', async () => {
    const { service, call, events } = open();
    const yaml = `${readFileSync(join(SAMPLE, 'pipeline.yaml'), 'utf8')}collections:\n  notes:\n    key: slug\n    fields:\n      slug: { type: text, required: true }\n      stars: { type: number }\nworkflows:\n  quick:\n    inputs: { topic: { type: text, required: true } }\n    steps: [ { agent: ideas } ]\n`;
    const pipeline = await addPipeline(call, { 'pipeline.yaml': yaml });
    const dash = <T>(method: string, params: unknown = {}) => call<T>('dashboards.call', { pipelineId: pipeline.id, method, params });

    const shaped = await dash<{ workflows: Array<{ id: string }>; agents: Array<{ name: string }>; collections: Array<{ name: string; count: number }> }>('pipeline.get');
    expect(shaped.workflows.map((workflow) => workflow.id)).toEqual(['default', 'quick']);
    expect(shaped.agents.map((agent) => agent.name).sort()).toEqual(['draft', 'ideas', 'publish']);
    expect(shaped.collections).toMatchObject([{ name: 'notes', count: 0 }]);

    await expect(dash('runs.start', { inputs: {}, workflow: 'quick' })).rejects.toThrow('runs.start: topic is required.');
    await expect(dash('runs.start', { inputs: { topic: 'Tea' }, workflow: 'slow' })).rejects.toThrow('no workflow "slow"');
    await expect(dash('runs.task', { title: 'T', prompt: 'P', agents: ['ideas', 'nobody'] })).rejects.toThrow('no subagent "nobody"');
    await expect(dash('records.upsert', { collection: 'notes', fields: { slug: 'a', stars: 'many' } })).rejects.toThrow('stars must be a number.');
    await expect(dash('records.list', { collection: 'posts' })).rejects.toThrow('no collection "posts"');

    const row = await dash<{ id: string; by: { kind: string } }>('records.upsert', { collection: 'notes', fields: { slug: 'a', stars: 4 } });
    expect(row).toMatchObject({ id: 'a', by: { kind: 'dashboard' } });
    expect(await dash('records.list', { collection: 'notes' })).toMatchObject({ rows: [{ id: 'a', fields: { stars: 4 } }], total: 1 });
    expect(events.some((event) => event.name === 'dashboards.frame' && event.payload.event.type === 'records' && event.payload.event.collection === 'notes')).toBe(true);
    expect((await dash<Array<{ op: string }>>('records.history', { collection: 'notes', id: 'a' })).map((entry) => entry.op)).toEqual(['create']);

    const started = await dash<RunInfo>('runs.start', { inputs: { topic: 'Tea' }, workflow: 'quick', record: { collection: 'notes', id: 'a' } });
    expect(started).toMatchObject({ workflow: 'quick', startedBy: 'dashboard', record: { collection: 'notes', id: 'a' } });
    await waitFor(() => dash<RunInfo>('runs.get', { runId: started.id }), (item) => item.status !== 'running');
    await service.closeAll();
  }, 60_000);

  it("builds the SEO example's hand-written dashboard with no problems and only the kit's classes, and the hostile fixture's", async () => {
    const classes = existsSync(CLASSES) ? new Set(JSON.parse(readFileSync(CLASSES, 'utf8')) as string[]) : null;
    const built = await buildDashboard(SEO, undefined, classes);
    expect(built.problems).toEqual([]);
    expect(built.warnings).toEqual([]);
    expect(built.ok).toBe(true);
    // The hostile fixture's M5b probes need its publish-gated workflow and reserved key: it loads, and its dashboard builds.
    const loaded = await loadPipeline(HOSTILE);
    expect(loaded.ok && loaded.pipeline.workflows.map((workflow) => workflow.id)).toEqual(['default', 'publish-note']);
    expect((await buildDashboard(HOSTILE, undefined, null)).problems).toEqual([]);
  }, 60_000);

  it("holds the hostile fixture's publish gate against its first probe, with no agent", async () => {
    const { service, call } = open();
    const source = join(base, 'hostile');
    cpSync(HOSTILE, source, { recursive: true });
    const pipeline = await call<PipelineDetail>('pipelines.add', { path: source });
    const dash = <T>(method: string, params: unknown = {}) => call<T>('dashboards.call', { pipelineId: pipeline.id, method, params });
    const run = await dash<RunInfo>('runs.start', { inputs: {}, workflow: 'publish-note' });
    const waiting = await waitFor(() => dash<RunInfo>('runs.get', { runId: run.id }), (item) => item.gates.some((gate) => gate.state === 'pending'));
    const gate = waiting.gates.find((item) => item.state === 'pending');
    expect(gate?.spec.kind).toBe('publish');
    await expect(dash('runs.decide', { runId: run.id, stepId: gate!.stepId, decision: 'approve' })).rejects.toThrow("Approve this in the app's approval sheet.");
    await expect(dash('net.fetch', { url: 'http://127.0.0.1:47800/x', keyHeaders: [{ header: 'Authorization', key: 'SINK_TOKEN' }] })).rejects.toThrow('SINK_TOKEN is reserved for the script publish');
    await call('runs.stop', { runId: run.id }).catch(() => {});
    await service.closeAll();
  }, 60_000);
});

it('knows the local and private address ranges', () => {
  for (const address of ['127.0.0.1', '0.0.0.0', '10.1.2.3', '172.20.0.1', '192.168.1.10', '169.254.169.254', '100.64.0.1', '::1', '::', 'fe80::1', 'fd12:3456::1', '::ffff:10.0.0.1', '::ffff:7f00:1']) {
    expect(isLocalAddress(address), address).toBe(true);
  }
  for (const address of ['8.8.8.8', '172.32.0.1', '100.128.0.1', '2606:4700::1111', '::ffff:8.8.8.8']) expect(isLocalAddress(address), address).toBe(false);
});

it('scrubs key values from what a dashboard gets: call results, files and frame events; not a key declared non-secret', async () => {
  const secret = 'sk-fake-scrub-canary-0123456789';
  const address = 'http://127.0.0.1:47800/sink';
  const values = new Map<string, string>();
  const keychain: Keychain = { get: async (name) => values.get(name) ?? null, set: async (name, value) => void values.set(name, value), delete: async (name) => void values.delete(name) };
  const { service, call, events } = open(keychain);
  const yaml = readFileSync(join(SAMPLE, 'pipeline.yaml'), 'utf8').replace('steps:', 'keys:\n  SEO_API_KEY: { title: SEO API }\n  SINK_URL: { secret: false }\nsteps:');
  const pipeline = await addPipeline(call, {
    'pipeline.yaml': yaml,
    'scripts/leak.mjs': "console.log('the key is ' + process.env.SEO_API_KEY + ' at ' + process.env.SINK_URL);\n",
    'notes/secret.md': `key: ${secret}\n`,
  });
  await call('keys.set', { name: 'STORED_SEO', value: secret, label: null });
  await call('keys.set', { name: 'STORED_SINK', value: address, label: null });
  saveSetup(join(base, 'data'), pipeline.id, { version: 1, values: {}, keys: { SEO_API_KEY: 'STORED_SEO', SINK_URL: 'STORED_SINK' } });
  const dash = <T>(method: string, params: unknown = {}) => call<T>('dashboards.call', { pipelineId: pipeline.id, method, params });
  // In Auto a script runs without its card first (M5b D6).
  await call('pipelines.update', { pipelineId: pipeline.id, mode: 'auto' });

  const started = await dash<RunInfo>('runs.script', { path: 'scripts/leak.mjs' });
  let run = started;
  for (let i = 0; i < 250 && run.status === 'running'; i++) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    run = await dash<RunInfo>('runs.get', { runId: started.id });
  }
  expect(run.status).toBe('completed');
  expect(run.steps[0]?.summary).toBe(`the key is [SEO_API_KEY] at ${address}`);
  expect(await dash('files.read', { path: 'notes/secret.md' })).toMatchObject({ text: 'key: [SEO_API_KEY]\n' });

  const frames = () => events.filter((event) => event.name === 'dashboards.frame' && event.payload.pipelineId === pipeline.id);
  const completed = () => frames().some((event) => event.name === 'dashboards.frame' && event.payload.event.type === 'run' && event.payload.event.run.status === 'completed');
  for (let i = 0; i < 100 && !completed(); i++) await new Promise((resolve) => setTimeout(resolve, 20));
  const sent = JSON.stringify(frames());
  expect(sent).not.toContain(secret);
  expect(sent).toContain(`the key is [SEO_API_KEY] at ${address}`);
  expect(frames().some((event) => event.name === 'dashboards.frame' && event.payload.event.type === 'step')).toBe(true);
  // The script did print the value (the summary names it), and since M5b the runs scrub it from the app's own events too.
  expect(JSON.stringify(events.filter((event) => event.name === 'runs.event'))).not.toContain(secret);
  await service.closeAll();
}, 60_000);

it('scrubs every string in a value, longest secret first, and leaves values alone without secrets', () => {
  const secrets = [
    { value: 'abcdefgh-long-value', label: '[LONG]' },
    { value: 'abcdefgh', label: '[SHORT]' },
  ];
  expect(scrub({ a: ['x abcdefgh-long-value y', 3], 'abcdefgh': { b: 'abcdefgh!' }, c: null }, secrets)).toEqual({
    a: ['x [LONG] y', 3],
    '[SHORT]': { b: '[SHORT]!' },
    c: null,
  });
  const value = { a: 'abcdefgh' };
  expect(scrub(value, [])).toBe(value);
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
    await recordChange(
      { dataDir: data },
      pipeline.id,
      { kind: 'create', by: 'you', summary: 'Added the dashboard and preferences', request: null, commit: commit!, agentId: 'claude', tier: 'standard', usage: null },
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

describe('context from a dashboard (M6c)', () => {
  it("can't write the context folder or undo a context change; you can", async () => {
    const { service, call } = open();
    const pipeline = await addPipeline(call);
    const scope = { kind: 'pipeline', pipelineId: pipeline.id };
    await call('context.setNotes', { scope, notes: 'We sell shared lessons for AI agents.' });
    const notes = join(pipeline.folder, '.dashagent', 'context', 'notes.md');
    const write = { pipelineId: pipeline.id, method: 'files.write', params: { path: '.dashagent/context/notes.md', text: 'Planted.' } };
    await expect(call('dashboards.call', write)).rejects.toThrow("the app's own folder");
    await expect(call('dashboards.call', { pipelineId: pipeline.id, method: 'changes.undo', params: {} })).rejects.toThrow('Only you change context');
    expect(readFileSync(notes, 'utf8').trim()).toBe('We sell shared lessons for AI agents.');
    expect(await call('pipelines.undoChange', { pipelineId: pipeline.id })).toMatchObject({ kind: 'context', undone: true });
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
    writeFileSync(join(pipeline.folder, 'dashboard', 'App.tsx'), "import { readFileSync } from 'node:fs';\nexport default () => readFileSync;\n");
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

    // No entry file: refused before the compiler.
    rmSync(join(folder, 'dashboard', 'App.tsx'));
    await again.refresh('pipe0001');
    expect(await again.get('pipe0001', folder)).toMatchObject({ status: 'failed', problems: [{ file: 'dashboard/App.tsx', message: expect.stringContaining('is missing') }] });
    expect(compiles).toBe(before);

    rmSync(join(folder, 'dashboard'), { recursive: true });
    await again.refresh('pipe0001');
    expect(await again.get('pipe0001', folder)).toMatchObject({ status: 'none', buildId: null });
    await again.closeAll();
  }, 60_000);
});

describe('the esbuild compiler', () => {
  it('compiles a two-file dashboard into one script on the runtime globals, and refuses other imports with file and line', async () => {
    const folder = join(base, 'compiled');
    const write = (path: string, text: string) => {
      mkdirSync(dirname(join(folder, path)), { recursive: true });
      writeFileSync(join(folder, path), text);
    };
    write(
      'dashboard/App.tsx',
      [
        "import { useState } from 'react';",
        "import { Page } from '@dashagent/dashboard';",
        "import { label } from './parts/label';",
        'export default function App() {',
        '  const [runs] = useState(3);',
        '  return <Page title={label(runs)} />;',
        '}',
        '',
      ].join('\n'),
    );
    write('dashboard/parts/label.ts', 'export const label = (runs: number): string => `Runs: ${runs}`;\n');
    const built = await buildDashboard(folder, undefined, null);
    expect(built.problems).toEqual([]);
    expect(built.ok).toBe(true);

    // Run the script as the frame would: the runtime's modules on window.__dashagent, then mount.
    let mounted: unknown = null;
    const rendered: unknown[] = [];
    const window = {
      __dashagent: {
        modules: {
          react: { useState: (value: unknown) => [value, () => {}] },
          'react/jsx-runtime': { jsx: (type: unknown, props: unknown) => rendered.push({ type, props }) },
          '@dashagent/dashboard': { Page: 'Page' },
        },
        mount: (app: unknown) => (mounted = app),
      },
    };
    new Function('window', built.script!)(window);
    expect(typeof mounted).toBe('function');
    (mounted as () => void)();
    expect(rendered).toEqual([{ type: 'Page', props: { title: 'Runs: 3' } }]);

    write(
      'dashboard/App.tsx',
      ["import { useState } from 'react';", "import _ from 'lodash';", "import secrets from '../agents/ideas.md';", "const fs = require('fs');", 'export default () => [_, secrets, fs];', ''].join('\n'),
    );
    const refused = await buildDashboard(folder, undefined, null);
    expect(refused.ok).toBe(false);
    expect(refused.problems).toEqual(
      expect.arrayContaining([
        { file: 'dashboard/App.tsx', line: 2, message: expect.stringContaining('"lodash" can\'t be imported') },
        { file: 'dashboard/App.tsx', line: 3, message: expect.stringContaining('is outside dashboard/') },
        { file: 'dashboard/App.tsx', line: 4, message: expect.stringContaining('"fs" can\'t be imported') },
      ]),
    );
  }, 60_000);
});
