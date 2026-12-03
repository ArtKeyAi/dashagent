import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDevLog } from '@halfdesk/host';
import { checkFields, loadSuite } from '@halfdesk/suite';
import { DevLogEntry, type DashboardFrameEvent, type RunInfo } from '@halfdesk/types';
import { createDevHost, type DevHost } from './host';
import { keysReader } from './keys';
import { makeScratch, removeFolder } from './scratch';
import { fixtureSuite, until } from './test-fixture';
import { worstRows } from './worst';

const SECRET = 'sk-live-very-secret-value-42';

describe('the dev host', () => {
  let suiteDir: string;
  let work: string;
  let logFile: string;
  let host: DevHost;
  let echo: Server;
  let echoPort: number;
  const events: DashboardFrameEvent[] = [];

  beforeAll(async () => {
    suiteDir = fixtureSuite();
    const dev = join(suiteDir, '.halfdesk-dev');
    work = await makeScratch(suiteDir, join(dev, 'work'), 'demo');
    writeFileSync(join(dev, 'keys.env'), `# real values\nAPI_TOKEN=${SECRET}\n`);
    logFile = join(dev, 'dev-log.jsonl');
    const keys = keysReader(join(dev, 'keys.env'));
    let current: DevHost | null = null;
    const log = createDevLog(logFile, { source: 'dev', secrets: () => current?.secrets() ?? [] });
    host = current = createDevHost({ folder: work, exports: join(dev, 'exports'), keys, log: (entry) => log.write(entry), emit: (event) => events.push(event), pace: 1 });
    // A local server that answers with the request's headers, so a key header comes back in the body.
    echo = createServer((request, response) => response.end(JSON.stringify(request.headers)));
    await new Promise<void>((resolve) => echo.listen(0, '127.0.0.1', resolve));
    echoPort = (echo.address() as AddressInfo).port;
  });

  afterAll(() => {
    host.dispose();
    echo.close();
    removeFolder(suiteDir);
  });

  const run = (runId: string) => host.call('runs.get', { runId }) as Promise<RunInfo>;

  it('reads and writes records on the scratch copy, with the day\'s edits log and a records event', async () => {
    const page = (await host.call('records.list', { collection: 'items' })) as { rows: Array<{ id: string }> };
    expect(page.rows.map((row) => row.id)).toEqual(['first']);
    await host.call('records.upsert', { collection: 'items', fields: { name: 'second', count: 2 } });
    expect(readdirSync(join(work, 'data', 'items')).some((name) => /^edits-\d{4}-\d{2}-\d{2}\.jsonl$/.test(name))).toBe(true);
    expect(events).toContainEqual({ type: 'records', collection: 'items' });
    // The suite folder itself is untouched.
    expect(readdirSync(join(suiteDir, 'data'))).toEqual(['items.json']);
  });

  it('answers files and bundles from the scratch copy', async () => {
    await host.call('files.write', { path: 'notes/draft.txt', text: 'hello' });
    expect(((await host.call('files.read', { path: 'notes/draft.txt' })) as { text: string }).text).toBe('hello');
    const listed = (await host.call('files.list', { glob: 'notes/**' })) as Array<{ path: string }>;
    expect(listed.map((file) => file.path)).toContain('notes/hello/note.md');
    const items = (await host.call('bundles.list', { name: 'notes' })) as Array<{ key: string; title: string | null }>;
    expect(items.map((item) => item.key)).toEqual(['hello']);
    await expect(host.call('files.read', { path: '../outside.txt' })).rejects.toThrow();
  });

  it('runs a quick script action for real and applies its record changes', async () => {
    const result = (await host.call('actions.run', { name: 'tally', inputs: { name: 'third' } })) as { kind: string; ok: boolean; records: number; summary: string };
    expect(result).toMatchObject({ kind: 'quick', ok: true, records: 1 });
    // The key's value never reaches the frame: the summary carries its label.
    expect(result.summary).toContain('[API_TOKEN]');
    const row = (await host.call('records.get', { collection: 'items', id: 'third' })) as { fields: { count: number } };
    expect(row.fields.count).toBe(2);
  });

  it('holds a gated action until a person approves it, then runs it with its reserved key', async () => {
    const started = (await host.call('actions.run', { name: 'ship', inputs: {} })) as { kind: 'run'; run: RunInfo };
    expect(started.kind).toBe('run');
    await until(async () => (await run(started.run.id)).status === 'waiting');
    const [gate] = host.pending();
    expect(gate).toMatchObject({ runId: started.run.id, target: 'action:ship' });
    // Nothing ran while it waited.
    await expect(host.call('records.get', { collection: 'items', id: 'shipped' })).rejects.toThrow();
    host.decide(started.run.id, gate!.stepId, 'approve');
    await until(async () => (await run(started.run.id)).status === 'completed');
    const done = await run(started.run.id);
    expect(done.steps[0]?.summary).toBe('shipped with its token');
    // A run's changes go to its own log, so undoing the run removes them.
    expect(readdirSync(join(work, 'data', 'items'))).toContain(`run-${done.number}-${done.id}.jsonl`);
  });

  it('plays a workflow as a simulated run of its subagents', async () => {
    const started = (await host.call('runs.start', { workflow: 'write', inputs: {} })) as RunInfo;
    expect(started.steps.map((step) => step.id)).toEqual(['writer']);
    await until(async () => (await run(started.id)).status === 'completed');
    expect(events.some((event) => event.type === 'step' && event.runId === started.id)).toBe(true);
  });

  it('refuses a call the app would refuse, with checkCall\'s reason', async () => {
    await expect(host.call('records.list', { collection: 'nope' })).rejects.toThrow(/no collection/);
    await expect(host.call('actions.run', { name: 'nope', inputs: {} })).rejects.toThrow(/no action/);
  });

  it('writes only entries that parse, and never a key value', async () => {
    // A key value sent as a header comes back in the response; one typed into a field goes into the call's params.
    const fetched = (await host.call('net.fetch', { url: `http://127.0.0.1:${echoPort}/`, keyHeaders: [{ header: 'x-token', key: 'API_TOKEN' }] })) as { body: string };
    expect(fetched.body).toContain('[API_TOKEN]');
    await host.call('records.upsert', { collection: 'items', fields: { name: 'leak', notes: `pasted ${SECRET}` } });
    const text = readFileSync(logFile, 'utf8');
    expect(text).not.toContain(SECRET);
    const entries = text.trim().split('\n').map((line) => DevLogEntry.parse(JSON.parse(line)));
    expect(new Set(entries.map((entry) => entry.type))).toEqual(new Set(['call', 'net', 'action', 'gate', 'run']));
    expect(entries.find((entry) => entry.type === 'net')).toMatchObject({ status: 200, keyHeaders: ['API_TOKEN'], refused: null });
  });
});

describe('worst-case rows', () => {
  it('pass the field check of every field type', async () => {
    const folder = fixtureSuite();
    try {
      const loaded = await loadSuite(folder);
      if (!loaded.ok) throw new Error(JSON.stringify(loaded.problems));
      const spec = loaded.suite.collections[0]!;
      const rows = worstRows(spec);
      expect(rows.length).toBe(200);
      for (const row of rows) expect(checkFields(spec, row, { creating: true })).toMatchObject({ ok: true });
      // Unique ids, missing optional fields, and the odd values the layout has to survive.
      expect(new Set(rows.map((row) => row['name'])).size).toBe(rows.length);
      expect(rows.some((row) => !('count' in row))).toBe(true);
      expect(rows.some((row) => typeof row['name'] === 'string' && /[֐-ۿ]/.test(row['name']))).toBe(true);
    } finally {
      removeFolder(folder);
    }
  });
});
