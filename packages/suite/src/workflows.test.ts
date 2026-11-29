import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultTurns, loadSuite, OLDER_DASHAGENT, parseManifest, STEPS_GONE } from './load';
import { BUNDLE_PATTERN_PROBLEM, QUICK_GATED } from './manifest';

/**
 * M6d `suite.yaml` v2: saved tasks, actions, bundles, outputs and MCP needs; the "older Dashagent" problem for the
 * removed keys; and the loader's checks. M5b's policies, collections and reservations still hold.
 */

const examples = join(import.meta.dirname, '..', 'examples');
const temps: string[] = [];

async function folderWith(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dashagent-workflows-'));
  temps.push(dir);
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(dir, path, '..'), { recursive: true });
    await writeFile(join(dir, path), text);
  }
  return dir;
}

afterEach(async () => {
  await Promise.all(temps.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const agent = (description: string) => `---\ndescription: ${description}\n---\nDo the work.\n`;

const library = {
  'AGENTS.md': '# Blog\n\nWrite, edit and publish a post.\n',
  'agents/writer.md': agent('Writes a post.'),
  'agents/editor.md': agent('Edits a post.'),
  'agents/outreach.md': agent('Drafts a pitch.'),
  'helpers/publish.mjs': 'console.log("published")\n',
  'helpers/check.py': 'print("ok")\n',
};

const problemsOf = async (files: Record<string, string>) => {
  const result = await loadSuite(await folderWith(files));
  if (result.ok) throw new Error('expected problems');
  return result.problems;
};

describe('suite.yaml v2 (M6d)', () => {
  it('loads saved tasks, actions, bundles, outputs and MCP needs, with the SOP as the default workflow', async () => {
    const folder = await folderWith({
      ...library,
      'suite.yaml': [
        'name: Blog',
        'inputs: { topic: { type: text } }',
        'keys: { BLOG_KEY: { title: Blog } }',
        'agents:',
        '  outreach: { gate: { kind: send, label: Send a pitch }, tier: fast }',
        'actions:',
        '  publish:',
        '    run: helpers/publish.mjs',
        "    args: [push, '{{inputs.slug}}']",
        '    inputs: { slug: { type: text, required: true } }',
        '    gate: { kind: publish, label: Publish the post }',
        '    keys: [BLOG_KEY]',
        '  check: { run: helpers/check.py, quick: true, timeout: 60 }',
        '  volume:',
        '    mcp: { server: seo, tool: api_request, args: { keyword: "{{inputs.keyword}}" } }',
        '    inputs: { keyword: { type: text, required: true } }',
        'mcp:',
        '  seo: { title: SEO data, tools: { api_request: read, delete_task: { gate: { kind: delete } } } }',
        'collections:',
        '  posts: { key: slug, fields: { slug: { type: text, required: true } } }',
        'bundles:',
        '  posts:',
        '    path: posts/{slug}',
        '    primary: post.md',
        '    collection: posts',
        '    parts: [request.json, { file: images/*, title: Images, optional: true, by: writer }]',
        'outputs: [reports/**, tracking.md]',
        'workflows:',
        '  write-post:',
        '    title: Write a post',
        '    instructions: Have the writer draft the post, then the editor tighten it.',
        '    agents: [writer, editor]',
        '  grow:',
        '    instructions: Grow traffic.',
      ].join('\n'),
    });
    const result = await loadSuite(folder);
    if (!result.ok) throw new Error(JSON.stringify(result.problems));
    const { suite } = result;
    expect(suite.workflows.map((workflow) => [workflow.id, workflow.instructions === null, workflow.agents.length, workflow.maxTurns])).toEqual([
      ['default', true, 3, 20],
      ['write-post', false, 2, 20],
      ['grow', false, 3, 20],
    ]);
    expect(suite.workflows[0]).toMatchObject({ title: 'Run the SOP', inputs: [{ id: 'topic' }] });
    expect(suite.actions.map((action) => [action.name, action.kind, action.quick, action.gate?.kind ?? null, action.timeoutSeconds])).toEqual([
      ['publish', 'script', false, 'publish', 600],
      ['check', 'script', true, null, 60],
      ['volume', 'mcp', false, null, 600],
    ]);
    expect(suite.actions[0]).toMatchObject({ run: 'helpers/publish.mjs', args: ['push', '{{inputs.slug}}'], keys: ['BLOG_KEY'], inputs: [{ id: 'slug', required: true }] });
    expect(suite.actions[0]?.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(suite.actions[2]).toMatchObject({ mcp: { server: 'seo', tool: 'api_request' }, hash: null });
    expect(suite.declares.actions?.map((action) => action.name)).toEqual(['publish', 'check', 'volume']);
    expect(suite.mcp).toEqual([{ name: 'seo', title: 'SEO data', why: null, required: true, tools: { api_request: 'read', delete_task: { gate: { kind: 'delete', label: null, cost: null } } } }]);
    expect(suite.declares.requirements.mcp?.map((need) => need.name)).toEqual(['seo']);
    expect(suite.bundles).toEqual([
      {
        name: 'posts',
        title: 'posts',
        description: null,
        path: 'posts/{slug}',
        key: 'slug',
        primary: 'post.md',
        meta: null,
        collection: 'posts',
        parts: [
          { file: 'request.json', title: 'request.json', optional: false, by: null },
          { file: 'images/*', title: 'Images', optional: true, by: 'writer' },
        ],
      },
    ]);
    expect(suite.outputs).toEqual(['reports/**', 'tracking.md']);
    // The owner of a reserved key is the gated action.
    expect(suite.agentPolicies[0]).toMatchObject({ agent: 'outreach', gate: { kind: 'send' }, tier: 'fast' });
  });

  it('caps a run at two turns per subagent, at least 20 and at most 100', () => {
    expect([0, 3, 10, 12, 30, 50, 80].map(defaultTurns)).toEqual([20, 20, 20, 24, 60, 100, 100]);
  });

  it('gives a manifest with a removed key one "older Dashagent" problem on that key, and says steps are gone for steps', () => {
    const steps = parseManifest(['name: Old', 'inputs: { topic: { type: text } }', 'steps:', '  - agent: writer', 'scripts: { a: { run: scripts/a.mjs } }'].join('\n'));
    expect(steps).toEqual({ ok: false, problems: [{ file: 'suite.yaml', line: 3, message: `${OLDER_DASHAGENT} ${STEPS_GONE}` }] });

    const runner = parseManifest(['name: Old', 'runner: coordinator'].join('\n'));
    expect(runner).toEqual({ ok: false, problems: [{ file: 'suite.yaml', line: 2, message: OLDER_DASHAGENT }] });

    const nested = parseManifest(['name: Old', 'workflows:', '  track:', '    title: Track', '    steps: [ { agent: writer } ]'].join('\n'));
    expect(nested).toEqual({ ok: false, problems: [{ file: 'suite.yaml', line: 5, message: `${OLDER_DASHAGENT} ${STEPS_GONE}` }] });

    const needs = parseManifest(['name: Old', 'requirements:', '  mcp: { seo: { title: SEO } }'].join('\n'));
    expect(needs).toEqual({ ok: false, problems: [{ file: 'suite.yaml', line: 3, message: OLDER_DASHAGENT }] });
  });

  it('refuses a folder that has only pipeline.yaml, with the same problem', async () => {
    const result = await loadSuite(await folderWith({ ...library, 'pipeline.yaml': 'name: Old\nsteps: [ { agent: writer } ]\n' }));
    expect(result).toEqual({ ok: false, name: expect.any(String), problems: [{ file: 'pipeline.yaml', line: null, message: OLDER_DASHAGENT }] });
  });

  it('refuses a quick action with a gate, and an action that runs both a file and a tool', async () => {
    const quick = parseManifest(['name: X', 'actions:', '  publish: { run: helpers/publish.mjs, quick: true, gate: { kind: publish } }'].join('\n'));
    expect(quick).toEqual({ ok: false, problems: [expect.objectContaining({ line: 3, message: `actions.publish.quick: ${QUICK_GATED}` })] });

    const both = parseManifest(['name: X', 'actions:', '  odd: { run: helpers/check.py, mcp: { server: seo, tool: t } }'].join('\n'));
    expect(both.ok).toBe(false);
    if (!both.ok) expect(both.problems[0]?.message).toContain('either a file (run) or an MCP tool (mcp)');
  });

  it('refuses a bundle path without exactly one {key} segment', () => {
    for (const path of ['posts', 'posts/{slug}/{part}', 'posts/{slug}*', '../posts/{slug}']) {
      const parsed = parseManifest(['name: X', 'bundles:', `  posts: { path: '${path}' }`].join('\n'));
      expect(parsed.ok, path).toBe(false);
      if (!parsed.ok && !path.startsWith('..')) expect(parsed.problems[0]?.message).toBe(`bundles.posts.path: ${BUNDLE_PATTERN_PROBLEM}`);
    }
    expect(parseManifest(['name: X', 'bundles:', "  posts: { path: 'content/posts/{slug}' }"].join('\n')).ok).toBe(true);
  });

  it("checks what the manifest names: run files, MCP servers, input templates, a bundle's collection and a workflow's subagents", async () => {
    const problems = await problemsOf({
      ...library,
      'suite.yaml': [
        'name: Broken',
        'actions:',
        '  gone: { run: helpers/missing.mjs }', // line 3
        '  inside: { run: .git/hooks/x }', // line 4
        '  tool: { mcp: { server: nowhere, tool: t } }', // line 5
        "  args: { run: helpers/check.py, args: ['{{inputs.nope}}'] }", // line 6
        'bundles:',
        "  posts: { path: 'posts/{slug}', collection: posts }", // line 8
        'workflows:',
        '  pitch: { instructions: Pitch., agents: [nobody] }', // line 10
        'agents:',
        '  writer: { mcp: [nowhere] }', // line 12
      ].join('\n'),
    });
    expect(problems).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ line: 3, message: 'There is no helpers/missing.mjs.' }),
        expect.objectContaining({ line: 4, message: expect.stringContaining("can't be run") }),
        expect.objectContaining({ line: 5, message: 'There is no MCP server "nowhere" in .mcp.json or under mcp.' }),
        expect.objectContaining({ line: 6, message: '{{inputs.nope}} names no input of this action.' }),
        expect.objectContaining({ line: 8, message: 'There is no collection "posts".' }),
        expect.objectContaining({ line: 10, message: 'There is no agents/nobody.md.' }),
        expect.objectContaining({ line: 12, message: 'There is no MCP server "nowhere" in .mcp.json or under mcp.' }),
      ]),
    );
  });

  it('refuses a reservation without an always-ask gate (a quick action can never reserve), and an MCP server using a reserved key', async () => {
    const problems = await problemsOf({
      ...library,
      '.mcp.json': JSON.stringify({ mcpServers: { blog: { command: 'node', args: ['bin/blog.mjs'], env: { TOKEN: '${SINK_TOKEN}' } } } }),
      'suite.yaml': ['name: Reserved', 'keys: { SINK_TOKEN: { title: Sink } }', 'actions:', '  check: { run: helpers/check.py, quick: true, keys: [SINK_TOKEN] }'].join('\n'),
    });
    expect(problems.map((problem) => problem.message)).toEqual(
      expect.arrayContaining([expect.stringContaining('can reserve keys'), expect.stringContaining('The MCP server "blog" uses SINK_TOKEN')]),
    );
  });

  it('accepts `secret: false` on a key, but not on a reserved one', async () => {
    const yaml = (sinkToken: string) =>
      [
        'name: Plain keys',
        `keys: { SINK_URL: { secret: false }, SINK_TOKEN: { ${sinkToken} } }`,
        'actions:',
        '  publish: { run: helpers/publish.mjs, gate: { kind: publish }, keys: [SINK_TOKEN] }',
      ].join('\n');
    const loaded = await loadSuite(await folderWith({ ...library, 'suite.yaml': yaml('title: Sink') }));
    if (!loaded.ok) throw new Error(JSON.stringify(loaded.problems));
    expect(loaded.suite.declares.keys).toEqual([
      { name: 'SINK_URL', title: 'SINK_URL', description: null, required: true, secret: false },
      { name: 'SINK_TOKEN', title: 'Sink', description: null, required: true },
    ]);
    const refused = await problemsOf({ ...library, 'suite.yaml': yaml('secret: false') });
    expect(refused).toEqual([expect.objectContaining({ line: 2, message: 'SINK_TOKEN is reserved by action publish, so it stays secret; remove `secret: false`.' })]);
  });

  it('needs AGENTS.md or a workflow, and keeps "default" for the SOP', async () => {
    const { 'AGENTS.md': _rules, ...noRules } = library;
    expect(await problemsOf({ ...noRules, 'suite.yaml': 'name: Empty\n' })).toEqual([expect.objectContaining({ message: expect.stringContaining('Nothing to run') })]);
    const tasksOnly = await loadSuite(await folderWith({ ...noRules, 'suite.yaml': 'name: Tasks\nworkflows: { grow: { instructions: Grow. } }\n' }));
    if (!tasksOnly.ok) throw new Error(JSON.stringify(tasksOnly.problems));
    expect(tasksOnly.suite.workflows.map((workflow) => workflow.id)).toEqual(['grow']);
    expect(await problemsOf({ ...library, 'suite.yaml': 'name: X\nworkflows: { default: { instructions: Go. } }\n' })).toEqual([
      expect.objectContaining({ line: 2, message: expect.stringContaining('"default" is the SOP') }),
    ]);
  });

  it('loads the examples and the importer fixture, each with the SOP as its default workflow', async () => {
    for (const name of ['sample', 'sample-coordinator', 'seo', 'blog', 'sales']) {
      const loaded = await loadSuite(join(examples, name));
      if (!loaded.ok) throw new Error(`${name}: ${JSON.stringify(loaded.problems)}`);
      expect(loaded.suite.workflows[0]).toMatchObject({ id: 'default', instructions: null });
    }
    const fixture = join(import.meta.dirname, '..', '..', 'importer', 'fixtures', 'dashagent-suite', 'tea-notes');
    const copy = await mkdtemp(join(tmpdir(), 'dashagent-workflows-'));
    temps.push(copy);
    await cp(fixture, copy, { recursive: true });
    const tea = await loadSuite(copy);
    if (!tea.ok) throw new Error(JSON.stringify(tea.problems));
    expect(tea.suite.workflows.map((workflow) => [workflow.id, workflow.agents])).toEqual([['default', ['draft', 'publish', 'research']]]);
  });
});
