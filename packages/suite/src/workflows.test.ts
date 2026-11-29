import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadSuite } from './load';
import { RunRecord } from './run/records';

/** M5b: workflows, script steps, agent policies, named scripts and collections, and that older suites load unchanged. */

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
  'agents/writer.md': agent('Writes a post.'),
  'agents/editor.md': agent('Edits a post.'),
  'agents/outreach.md': agent('Drafts a pitch.'),
  'scripts/publish.mjs': 'console.log("published")\n',
  'scripts/rank.mjs': 'console.log("ranked")\n',
};

describe('workflows (M5b)', () => {
  it('loads named workflows, script steps, policies, scripts and collections beside the default workflow', async () => {
    const folder = await folderWith({
      ...library,
      'suite.yaml': [
        'name: SEO',
        'inputs: { topic: { type: text } }',
        'steps: [ { agent: writer }, { agent: editor } ]',
        'keys: { SINK_TOKEN: { title: Sink } }',
        'agents:',
        '  outreach: { gate: { kind: send, label: Send a pitch }, tier: fast }',
        'scripts:',
        '  publish: { run: scripts/publish.mjs, gate: { kind: publish }, keys: [SINK_TOKEN] }',
        'collections:',
        '  backlinks:',
        '    key: url',
        '    fields: { url: { type: text, required: true }, status: { type: choice, options: [found, pitched] } }',
        'workflows:',
        '  track:',
        '    inputs: { day: { type: number, default: 1 } }',
        '    steps: [ { script: scripts/rank.mjs, args: ["--day", "{{inputs.day}}"] } ]',
        '  grow:',
        '    title: Grow traffic',
        '    instructions: Write a post and pitch it.',
        '    agents: [writer, editor, outreach]',
      ].join('\n'),
    });
    const result = await loadSuite(folder);
    if (!result.ok) throw new Error(JSON.stringify(result.problems));
    const { suite } = result;
    expect(suite.workflows.map((workflow) => [workflow.id, workflow.kind])).toEqual([
      ['default', 'steps'],
      ['track', 'steps'],
      ['grow', 'free'],
    ]);
    expect(suite.workflows[1]?.steps[0]).toMatchObject({ id: 'rank', script: { ref: 'scripts/rank.mjs', args: ['--day', '{{inputs.day}}'] } });
    expect(suite.workflows[2]).toMatchObject({ agents: ['writer', 'editor', 'outreach'], maxTurns: 20 });
    expect(suite.agentPolicies[0]).toMatchObject({ agent: 'outreach', gate: { kind: 'send' }, tier: 'fast' });
    expect(suite.scripts[0]).toMatchObject({ name: 'publish', path: 'scripts/publish.mjs', keys: ['SINK_TOKEN'], timeoutSeconds: 600 });
    expect(suite.scripts[0]?.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(suite.collections[0]).toMatchObject({ name: 'backlinks', key: 'url' });
    expect(suite.declares.collections?.[0]?.fields.map((field) => field.id)).toEqual(['url', 'status']);
  });

  it('reports the new keys with file and line', async () => {
    const folder = await folderWith({
      ...library,
      'suite.yaml': [
        'name: Broken',
        'steps: [ { agent: writer } ]',
        'workflows:',
        '  pitch:',
        '    steps: [ { script: tools/send.sh } ]', // line 5: not under scripts/ or bin/
        '  both:',
        '    instructions: Go.',
        '    steps: [ { agent: writer } ]', // a workflow can't have both
        'collections:',
        '  links: { key: nope, fields: { url: { type: text } } }', // line 10: the key isn't a field
      ].join('\n'),
    });
    const result = await loadSuite(folder);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.problems).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ file: 'suite.yaml', line: 7, message: expect.stringContaining('either steps or instructions') }),
      ]),
    );
  });

  it('reports a bad script path and a collection key that is not a field', async () => {
    const folder = await folderWith({
      ...library,
      'suite.yaml': [
        'name: Broken',
        'steps: [ { agent: writer } ]',
        'workflows:',
        '  pitch:',
        '    steps: [ { script: tools/send.sh } ]',
        'collections:',
        '  links: { key: nope, fields: { url: { type: text } } }',
      ].join('\n'),
    });
    const result = await loadSuite(folder);
    if (result.ok) throw new Error('expected problems');
    expect(result.problems).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ line: 5, message: expect.stringContaining("isn't a script") }),
        expect.objectContaining({ line: 7, message: 'The key "nope" isn\'t one of the fields.' }),
      ]),
    );
  });

  it('refuses a reservation without an always-ask gate, and an MCP server using a reserved key', async () => {
    const folder = await folderWith({
      ...library,
      '.mcp.json': JSON.stringify({ mcpServers: { blog: { command: 'node', args: ['bin/blog.mjs'], env: { TOKEN: '${SINK_TOKEN}' } } } }),
      'suite.yaml': [
        'name: Reserved',
        'steps: [ { agent: writer } ]',
        'keys: { SINK_TOKEN: { title: Sink } }',
        'scripts:',
        '  rank: { run: scripts/rank.mjs, keys: [SINK_TOKEN] }',
      ].join('\n'),
    });
    const result = await loadSuite(folder);
    if (result.ok) throw new Error('expected problems');
    expect(result.problems.map((problem) => problem.message)).toEqual(
      expect.arrayContaining([expect.stringContaining('can reserve keys'), expect.stringContaining('The MCP server "blog" uses SINK_TOKEN')]),
    );
  });

  it('accepts `secret: false` on a key, but not on a reserved one', async () => {
    const yaml = (sinkToken: string) =>
      [
        'name: Plain keys',
        'steps: [ { agent: writer } ]',
        `keys: { SINK_URL: { secret: false }, SINK_TOKEN: { ${sinkToken} } }`,
        'scripts:',
        '  publish: { run: scripts/publish.mjs, gate: { kind: publish }, keys: [SINK_TOKEN] }',
      ].join('\n');
    const loaded = await loadSuite(await folderWith({ ...library, 'suite.yaml': yaml('title: Sink') }));
    if (!loaded.ok) throw new Error(JSON.stringify(loaded.problems));
    expect(loaded.suite.declares.keys).toEqual([
      { name: 'SINK_URL', title: 'SINK_URL', description: null, required: true, secret: false },
      { name: 'SINK_TOKEN', title: 'Sink', description: null, required: true },
    ]);

    const refused = await loadSuite(await folderWith({ ...library, 'suite.yaml': yaml('secret: false') }));
    if (refused.ok) throw new Error('expected problems');
    expect(refused.problems).toEqual([expect.objectContaining({ line: 3, message: 'SINK_TOKEN is reserved by script publish, so it stays secret; remove `secret: false`.' })]);
  });

  it('loads the M3 examples and every importer fixture suite unchanged, each with a default workflow', async () => {
    const steps = await loadSuite(join(examples, 'sample'));
    const coordinator = await loadSuite(join(examples, 'sample-coordinator'));
    if (!steps.ok || !coordinator.ok) throw new Error('an example stopped loading');
    expect(steps.suite.workflows.map((workflow) => [workflow.id, workflow.kind, workflow.steps.length])).toEqual([['default', 'steps', 3]]);
    expect(steps.suite.steps.every((step) => step.script === null)).toBe(true);
    expect(coordinator.suite.workflows.map((workflow) => [workflow.id, workflow.kind])).toEqual([['default', 'free']]);

    const fixture = join(import.meta.dirname, '..', '..', 'importer', 'fixtures', 'dashagent-suite', 'tea-notes');
    const copy = await mkdtemp(join(tmpdir(), 'dashagent-workflows-'));
    temps.push(copy);
    await cp(fixture, copy, { recursive: true });
    const tea = await loadSuite(copy);
    if (!tea.ok) throw new Error(JSON.stringify(tea.problems));
    expect(tea.suite.workflows[0]?.id).toBe('default');
  });

  it('reads a run record written before M5b', () => {
    const old = {
      version: 1,
      id: 'abcd1234',
      suiteId: 'efgh5678',
      number: 3,
      status: 'completed',
      runner: 'steps',
      agentId: 'claude',
      mode: 'acceptEdits',
      alwaysAsk: true,
      inputs: { topic: 'Tea' },
      startedAt: 1,
      endedAt: 2,
      plan: [{ id: 'ideas', agent: 'ideas' }],
      gates: [],
      feedback: [],
      checkpoints: { before: null, run: null, undo: null },
      error: null,
    };
    expect(RunRecord.parse(old)).toMatchObject({ number: 3, kind: 'suite' });
  });
});
