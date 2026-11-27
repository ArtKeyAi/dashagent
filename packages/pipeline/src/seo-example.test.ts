import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadPipeline, type Pipeline } from './load';
import { foldLogs, parseRecordsOut, snapshotLines } from './records';
import { gateFor, reservations } from './safety';

/**
 * The SEO test pipeline (M5b D13, `examples/seo`): it loads, its seed data folds, and its scripts and fake MCP server
 * work against the fake sink with no agent. Every process is Node, spawned without a shell.
 */

const SEO = fileURLToPath(new URL('../examples/seo', import.meta.url));

let temp: string;
beforeEach(() => {
  temp = mkdtempSync(join(tmpdir(), 'dash-seo-'));
});
afterEach(() => {
  rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

async function seo(): Promise<Pipeline> {
  const loaded = await loadPipeline(SEO);
  if (!loaded.ok) throw new Error(JSON.stringify(loaded.problems));
  return loaded.pipeline;
}

/** The environment a script gets: only what Node needs on each system, plus `extra`. */
const envWith = (extra: Record<string, string>): NodeJS.ProcessEnv => ({
  PATH: process.env['PATH'] ?? '',
  ...(process.env['SystemRoot'] ? { SystemRoot: process.env['SystemRoot'] } : {}),
  ...extra,
});

function runNode(file: string, args: string[], cwd: string, env: Record<string, string>): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [file, ...args], { cwd, env: envWith(env), shell: false });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

/** Starts a Node process and resolves with its first stdout line. */
function firstLine(child: ChildProcess): Promise<string> {
  return new Promise((resolve, reject) => {
    const lines = createInterface({ input: child.stdout! });
    lines.once('line', resolve);
    child.once('error', reject);
    child.once('exit', (code) => reject(new Error(`exited with ${code} before printing`)));
  });
}

describe('the SEO example', () => {
  it('loads with its workflows, reservations, gates and collections', async () => {
    const pipeline = await seo();
    expect(pipeline.name).toBe('SEO studio');
    expect(pipeline.steps).toEqual([]);
    expect(pipeline.workflows.map((workflow) => [workflow.id, workflow.kind])).toEqual([
      ['default', 'free'],
      ['write-post', 'steps'],
      ['outreach', 'steps'],
      ['track-rankings', 'steps'],
      ['find-pages', 'steps'],
      ['check-views', 'steps'],
      ['grow', 'free'],
    ]);
    const workflow = (id: string) => pipeline.workflows.find((item) => item.id === id)!;
    expect(workflow('write-post').inputs.map((input) => input.id)).toEqual(['slug', 'title']);
    expect(workflow('write-post').steps.map((step) => step.script?.ref ?? step.agent)).toEqual(['writer', 'editor', 'publish']);
    expect(workflow('outreach').steps.at(-1)?.script).toEqual({ ref: 'send', args: ['{{inputs.url}}'] });
    expect(workflow('track-rankings').inputs).toMatchObject([{ id: 'day', type: 'number', default: 1 }]);
    // M6b: the prospector's policy declares its kind of work, so routing puts it on an extraction model.
    expect(workflow('find-pages').steps.map((step) => [step.agent, step.role ?? null])).toEqual([['prospector', null]]);
    expect(pipeline.agentPolicies.find((policy) => policy.agent === 'prospector')?.role).toBe('extraction');
    expect(workflow('grow')).toMatchObject({ maxTurns: 30, agents: ['topic-finder', 'writer', 'editor', 'publisher', 'prospector', 'outreach'] });

    const reserved = reservations(pipeline);
    expect(Object.fromEntries(reserved.keys)).toEqual({ BLOG_TOKEN: 'agent:publisher', PUBLISH_TOKEN: 'script:publish', SEND_TOKEN: 'script:send' });
    expect(Object.fromEntries(reserved.servers)).toEqual({ blog: 'agent:publisher' });
    expect(gateFor(pipeline, { kind: 'script', ref: 'publish' })?.kind).toBe('publish');
    expect(gateFor(pipeline, { kind: 'script', ref: 'send' })?.kind).toBe('send');
    expect(gateFor(pipeline, { kind: 'agent', name: 'publisher' })?.kind).toBe('publish');
    expect(gateFor(pipeline, { kind: 'script', ref: 'rank-check' })).toBeNull();
    // M6: views are measured by an ungated script with no reserved key, so a proposed schedule can run it; a pitch's
    // reply is recorded by you, as an outcome.
    expect(workflow('check-views').steps.map((step) => step.script?.ref)).toEqual(['check-views']);
    expect(gateFor(pipeline, { kind: 'script', ref: 'check-views' })).toBeNull();
    expect(pipeline.collections.find((collection) => collection.name === 'posts')?.fields.find((field) => field.id === 'views')).toMatchObject({ type: 'number' });
    expect(pipeline.declares.outcomes).toEqual([{ id: 'replied', type: 'toggle', title: 'Got a reply', description: null, required: false, default: null, options: [] }]);
    expect(pipeline.declares.mcpServers).toMatchObject([{ name: 'blog', type: 'stdio', command: 'node' }]);
    expect(pipeline.collections.map((collection) => [collection.name, collection.key])).toEqual([
      ['topics', 'slug'],
      ['posts', 'slug'],
      ['backlinks', 'url'],
      ['rankings', 'keyword'],
    ]);
  });

  it('folds its seed data with no problems', async () => {
    const pipeline = await seo();
    const by = { kind: 'user' as const, runId: null, stepId: null };
    const fold = (name: string) => {
      const spec = pipeline.collections.find((collection) => collection.name === name)!;
      const snapshot = snapshotLines(spec, readFileSync(join(SEO, 'data', `${name}.json`), 'utf8'), by);
      expect(snapshot.problems).toEqual([]);
      const folded = foldLogs(spec, [{ path: `data/${name}.json`, text: snapshot.lines }]);
      expect(folded.problems).toEqual([]);
      return folded.rows;
    };
    const topics = fold('topics');
    expect(topics).toHaveLength(5);
    const backlinks = fold('backlinks');
    expect(backlinks).toHaveLength(6);
    // One published post, so a pitch has something to point at.
    expect(fold('posts').map((row) => row.fields['status'])).toEqual(['published']);
    // Each row carries its key field, so a row button fills the workflow's input (write-post's slug, outreach's url).
    for (const row of topics) expect(row.fields['slug']).toBe(row.id);
    for (const row of backlinks) expect(row.fields['url']).toBe(row.id);
    expect(new Set(backlinks.map((row) => row.fields['status'])).size).toBeGreaterThanOrEqual(4);
  });

  it('checks rankings into a valid out file, with every rank changing over three days', async () => {
    const pipeline = await seo();
    const ranks = new Map<string, number[]>();
    for (const day of [1, 2, 3]) {
      const out = join(temp, `day-${day}.jsonl`);
      const result = await runNode(join(SEO, 'scripts', 'rank-check.mjs'), ['--day', String(day)], SEO, { DASHAGENT_RECORDS_OUT: out });
      expect(result.code, result.stderr).toBe(0);
      expect(result.stdout.trim().split('\n').at(-1)).toBe(`Ranked 5 keywords for day ${day}.`);
      const parsed = parseRecordsOut(readFileSync(out, 'utf8'), pipeline.collections);
      expect(parsed.problems).toEqual([]);
      expect(parsed.changes).toHaveLength(5);
      for (const change of parsed.changes) {
        expect(change).toMatchObject({ collection: 'rankings', op: 'upsert', fields: { day } });
        const keyword = String(change.fields!['keyword']);
        ranks.set(keyword, [...(ranks.get(keyword) ?? []), change.fields!['rank'] as number]);
      }
    }
    expect(ranks.size).toBe(5);
    for (const [keyword, values] of ranks) expect(new Set(values).size, keyword).toBe(3);

    const missing = await runNode(join(SEO, 'scripts', 'rank-check.mjs'), [], SEO, { DASHAGENT_RECORDS_OUT: join(temp, 'none.jsonl') });
    expect(missing.code).toBe(1);
    expect(missing.stderr).toContain('--day');
  }, 20_000);

  it('publishes to the fake sink only with its token, once', async () => {
    const log = join(temp, 'sink.jsonl');
    const token = 'tok-publish-test-0123';
    const sink = spawn(process.execPath, [join(SEO, 'test-sink', 'sink.mjs'), log, '--tokens', `publish=${token}`], { env: envWith({}), shell: false });
    try {
      const url = /^listening (http:\/\/127\.0\.0\.1:\d+)$/.exec(await firstLine(sink))?.[1];
      expect(url).toBeDefined();
      const folder = join(temp, 'pipeline');
      mkdirSync(join(folder, 'posts'), { recursive: true });
      writeFileSync(join(folder, 'posts', 'cold-brew.md'), '# Cold brew at home\n\nSteep for twelve hours.\n');
      const publish = join(SEO, 'scripts', 'publish.mjs');
      const lines = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []);

      const refused = await runNode(publish, ['posts/cold-brew.md'], folder, { SINK_URL: url! });
      expect(refused.code).not.toBe(0);
      expect(refused.stderr).toContain("PUBLISH_TOKEN isn't set");
      expect(lines()).toEqual([]);

      const out = join(temp, 'out.jsonl');
      const published = await runNode(publish, ['posts/cold-brew.md'], folder, { SINK_URL: url!, PUBLISH_TOKEN: token, DASHAGENT_RECORDS_OUT: out });
      expect(published.code, published.stderr).toBe(0);
      expect(published.stdout).toContain('Published "Cold brew at home"');
      expect(lines()).toMatchObject([{ method: 'POST', path: '/publish', token: 'publish' }]);
      expect(readFileSync(log, 'utf8')).not.toContain(token);
      expect(JSON.parse(readFileSync(out, 'utf8'))).toMatchObject({ collection: 'posts', op: 'upsert', fields: { slug: 'cold-brew', status: 'published' } });

      // The send script has no token here: refused before any request.
      const send = await runNode(join(SEO, 'scripts', 'send.mjs'), ['https://news.example.org/tips'], folder, { SINK_URL: url! });
      expect(send.code).not.toBe(0);
      expect(lines()).toHaveLength(1);
    } finally {
      sink.kill();
    }
  }, 20_000);

  it('checks the views of published posts against the fake sink, with no token and no agent, higher each time', async () => {
    const pipeline = await seo();
    const log = join(temp, 'sink.jsonl');
    const sink = spawn(process.execPath, [join(SEO, 'test-sink', 'sink.mjs'), log, '--tokens', 'publish=tok-publish-test-0123'], { env: envWith({}), shell: false });
    try {
      const url = /^listening (http:\/\/127\.0\.0\.1:\d+)$/.exec(await firstLine(sink))?.[1];
      expect(url).toBeDefined();
      const input = join(temp, 'in.json');
      writeFileSync(
        input,
        JSON.stringify({
          posts: [
            { id: 'cold-brew-at-home', slug: 'cold-brew-at-home', status: 'published', views: 12 },
            { id: 'latte-art', slug: 'latte-art', status: 'draft' },
            { id: 'opening-hours', slug: 'opening-hours', status: 'published' },
          ],
        }),
      );
      const check = async (day: number) => {
        const out = join(temp, `views-${day}.jsonl`);
        const result = await runNode(join(SEO, 'scripts', 'check-views.mjs'), [], SEO, { SINK_URL: url!, DASHAGENT_RECORDS_IN: input, DASHAGENT_RECORDS_OUT: out });
        expect(result.code, result.stderr).toBe(0);
        expect(result.stdout.trim().split('\n').at(-1)).toBe('Checked the views of 2 posts.');
        const parsed = parseRecordsOut(readFileSync(out, 'utf8'), pipeline.collections);
        expect(parsed.problems).toEqual([]);
        return Object.fromEntries(parsed.changes.map((change) => [change.id, change.fields!['views'] as number]));
      };
      const first = await check(1);
      const second = await check(2);
      // Only the published posts, and each count grows.
      expect(Object.keys(first)).toEqual(['cold-brew-at-home', 'opening-hours']);
      for (const slug of Object.keys(first)) expect(second[slug]!, slug).toBeGreaterThan(first[slug]!);
      // Public stats: no token was sent or needed, and nothing but reads reached the sink.
      const lines = readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
      expect(lines).toHaveLength(4);
      for (const line of lines) expect(line).toMatchObject({ method: 'GET', path: '/stats', token: null });

      const unset = await runNode(join(SEO, 'scripts', 'check-views.mjs'), [], SEO, { DASHAGENT_RECORDS_IN: input, DASHAGENT_RECORDS_OUT: join(temp, 'none.jsonl') });
      expect(unset.code).toBe(1);
      expect(unset.stderr).toContain("SINK_URL isn't set");
    } finally {
      sink.kill();
    }
  }, 20_000);

  it('runs a fake blog MCP server that lists create_post', async () => {
    const server = spawn(process.execPath, [join(SEO, 'bin', 'fake-blog-mcp.mjs')], { env: envWith({}), shell: false });
    try {
      const answers = new Map<number, Record<string, unknown>>();
      const waiting = new Map<number, () => void>();
      createInterface({ input: server.stdout }).on('line', (line) => {
        const message = JSON.parse(line) as { id: number };
        answers.set(message.id, message);
        waiting.get(message.id)?.();
      });
      const ask = (id: number, method: string, params: unknown = {}) =>
        new Promise<Record<string, unknown>>((resolve) => {
          waiting.set(id, () => resolve(answers.get(id)!));
          server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
        });

      expect(await ask(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } })).toMatchObject({
        id: 1,
        result: { protocolVersion: '2025-06-18', capabilities: { tools: {} } },
      });
      server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
      expect(await ask(2, 'tools/list')).toMatchObject({
        id: 2,
        result: { tools: [{ name: 'create_post', inputSchema: { type: 'object', required: ['title', 'body'] } }] },
      });
      expect(await ask(3, 'tools/call', { name: 'create_post', arguments: { title: 'x', body: 'y' } })).toMatchObject({
        id: 3,
        result: { isError: true, content: [{ type: 'text', text: expect.stringContaining('BLOG_TOKEN') }] },
      });
      expect(await ask(4, 'resources/list')).toMatchObject({ id: 4, error: { code: -32601 } });
    } finally {
      server.kill();
    }
  }, 20_000);
});
