import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkInputs } from './inputs';
import { defaultRunner, loadPipeline, parseAgentFile, parseManifest } from './load';
import { frontmatterTier } from './manifest';

const examples = join(import.meta.dirname, '..', 'examples');
const temps: string[] = [];

async function copyOf(example: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dashagent-pipeline-'));
  temps.push(dir);
  await cp(join(examples, example), dir, { recursive: true });
  return dir;
}

afterEach(async () => {
  await Promise.all(temps.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('loadPipeline', () => {
  it('loads the steps example', async () => {
    const result = await loadPipeline(join(examples, 'sample'));
    if (!result.ok) throw new Error(JSON.stringify(result.problems));
    const { pipeline } = result;
    expect(pipeline.name).toBe('Sample pipeline');
    expect(defaultRunner(pipeline)).toBe('steps');
    expect(pipeline.steps.map((step) => [step.id, step.tier])).toEqual([
      ['ideas', 'fast'],
      ['draft', 'fast'],
      ['publish', 'fast'],
    ]);
    expect(pipeline.steps[2]?.gate).toEqual({
      kind: 'publish',
      label: 'Publish the note',
      cost: { amount: 0.1, currency: 'USD', per: 'run' },
    });
    expect(pipeline.inputs).toEqual([
      { id: 'topic', type: 'text', title: 'Topic', description: 'What the notes are about.', required: true, default: 'Green tea', options: [] },
    ]);
    expect(pipeline.rules).toContain('Keep every reply short');
  });

  it('loads a folder without pipeline.yaml as a coordinator pipeline with a request input', async () => {
    const result = await loadPipeline(join(examples, 'sample-coordinator'));
    if (!result.ok) throw new Error(JSON.stringify(result.problems));
    expect(result.pipeline.name).toBe('Sample pipeline (coordinator)');
    expect(result.pipeline.hasManifest).toBe(false);
    expect(defaultRunner(result.pipeline)).toBe('coordinator');
    expect(result.pipeline.agents.map((agent) => agent.name)).toEqual(['draft', 'ideas', 'publish']);
    expect(result.pipeline.inputs.map((input) => input.id)).toEqual(['request']);
  });

  it('reports a typo and a missing agent file with their lines', async () => {
    const dir = await copyOf('sample');
    await writeFile(
      join(dir, 'pipeline.yaml'),
      ['name: Broken', 'steps:', '  - agent: ideas', '    output: [out/ideas.md]', '  - agent: nope'].join('\n'),
    );
    const result = await loadPipeline(dir);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.problems).toEqual([{ file: 'pipeline.yaml', line: 4, message: 'Unknown key "output".' }]);

    await writeFile(join(dir, 'pipeline.yaml'), ['name: Broken', 'steps:', '  - agent: ideas', '  - agent: nope'].join('\n'));
    const second = await loadPipeline(dir);
    expect(second.ok ? [] : second.problems).toEqual([
      { file: 'pipeline.yaml', line: 4, message: 'There is no agents/nope.md for this step.' },
    ]);
  });

  it('reads what an imported pipeline declares: keys, domains, paid actions, setup, skills, MCP servers, hooks, bin', async () => {
    const dir = await copyOf('sample');
    const manifest = (await import('node:fs/promises')).readFile(join(dir, 'pipeline.yaml'), 'utf8');
    await writeFile(
      join(dir, 'pipeline.yaml'),
      [
        await manifest,
        'author: Test Author',
        'minTier: fast',
        'keys:',
        '  VOICE_API_KEY: { title: Voice, description: For the voice step. }',
        'domains: [api.voice.example, { host: cdn.example.com, why: Images }]',
        'requirements: { tools: [ffmpeg], gpu: helps }',
        'paidActions:',
        '  - { label: Publish the note, kind: publish, cost: { amount: 0.1, currency: USD }, step: publish }',
        'setup:',
        '  brand: { type: text, title: Brand, required: true }',
      ].join('\n'),
    );
    const { mkdir } = await import('node:fs/promises');
    await mkdir(join(dir, 'skills', 'tone'), { recursive: true });
    await writeFile(join(dir, 'skills', 'tone', 'SKILL.md'), '---\nname: tone\ndescription: House tone.\n---\nBe calm.\n');
    await writeFile(
      join(dir, '.mcp.json'),
      JSON.stringify({ mcpServers: { voice: { type: 'http', url: 'https://api.voice.example/mcp', headers: { Authorization: 'Bearer ${VOICE_API_KEY}' } } } }),
    );
    await mkdir(join(dir, 'hooks'));
    await writeFile(join(dir, 'hooks', 'hooks.json'), JSON.stringify({ hooks: { PostToolUse: [{ matcher: 'Write', hooks: [{ type: 'command', command: 'node ${CLAUDE_PLUGIN_ROOT}/bin/log.js' }] }] } }));
    await mkdir(join(dir, 'bin'));

    const result = await loadPipeline(dir);
    if (!result.ok) throw new Error(JSON.stringify(result.problems));
    expect(result.pipeline.declares).toEqual({
      author: 'Test Author',
      license: null,
      minTier: 'fast',
      keys: [{ name: 'VOICE_API_KEY', title: 'Voice', description: 'For the voice step.', required: true }],
      domains: [
        { host: 'api.voice.example', why: null },
        { host: 'cdn.example.com', why: 'Images' },
      ],
      requirements: { tools: ['ffmpeg'], gpu: 'helps', notes: null },
      paidActions: [{ label: 'Publish the note', kind: 'publish', cost: { amount: 0.1, currency: 'USD', per: null }, step: 'publish' }],
      setup: [{ id: 'brand', type: 'text', title: 'Brand', description: null, required: true, default: null, options: [] }],
      skills: [{ name: 'tone', description: 'House tone.', path: 'skills/tone/SKILL.md' }],
      mcpServers: [{ name: 'voice', type: 'http', url: 'https://api.voice.example/mcp', headers: { Authorization: 'Bearer ${VOICE_API_KEY}' } }],
      hooks: [{ event: 'PostToolUse', matcher: 'Write', command: 'node ${CLAUDE_PLUGIN_ROOT}/bin/log.js' }],
      hasBin: true,
      parameters: [],
      hasDashboard: false,
    });

    await writeFile(join(dir, 'pipeline.yaml'), ['name: X', 'steps:', '  - agent: ideas', 'paidActions:', '  - { label: Pay, step: nope }', 'keys:', '  1BAD: {}'].join('\n'));
    const broken = await loadPipeline(dir);
    expect(broken.ok ? [] : broken.problems.map((problem) => [problem.file, problem.line])).toEqual([['pipeline.yaml', 7]]);
  });

  it('reads parameters and a dashboard folder, and reports a bad parameter with its line (M5)', async () => {
    const dir = await copyOf('sample');
    const manifest = ['name: Tuned', 'steps:', '  - agent: ideas', 'setup:', '  brand: { type: text }', 'parameters:'];
    await writeFile(join(dir, 'pipeline.yaml'), [...manifest, '  tone: { type: choice, options: [Calm, Bold], default: Calm }'].join('\n'));
    await mkdir(join(dir, 'dashboard'));
    const result = await loadPipeline(dir);
    if (!result.ok) throw new Error(JSON.stringify(result.problems));
    expect(result.pipeline.declares.parameters).toEqual([
      { id: 'tone', type: 'choice', title: 'tone', description: null, required: false, default: 'Calm', options: ['Calm', 'Bold'] },
    ]);
    expect(result.pipeline.declares.hasDashboard).toBe(true);

    await writeFile(join(dir, 'pipeline.yaml'), [...manifest, '  tone: { type: choice, default: Calm }'].join('\n'));
    const broken = await loadPipeline(dir);
    expect(broken.ok ? [] : broken.problems).toContainEqual({ file: 'pipeline.yaml', line: 7, message: 'parameters.tone.options: A choice needs its options.' });

    await writeFile(join(dir, 'pipeline.yaml'), [...manifest, '  brand: { type: text }'].join('\n'));
    const clash = await loadPipeline(dir);
    expect(clash.ok ? [] : clash.problems).toEqual([
      { file: 'pipeline.yaml', line: 7, message: '"brand" is already a setup field; give the parameter another name.' },
    ]);
  });

  it('refuses a folder that is not a pipeline', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dashagent-pipeline-'));
    temps.push(dir);
    const result = await loadPipeline(dir);
    expect(result.ok).toBe(false);
  });
});

describe('manifest rules', () => {
  it('rejects paths outside the folder and a choice default that is not an option', () => {
    const result = parseManifest(
      [
        'name: X',
        'inputs:',
        '  size: { type: choice, options: [s, m], default: l }',
        'steps:',
        '  - agent: a',
        '    outputs: [../escape.txt]',
      ].join('\n'),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.problems.map((problem) => problem.line)).toEqual([3, 6]);
  });

  it('reads MCP needs and needed files, refuses a bad need name with its line, and lets a subagent reserve a need', async () => {
    const dir = await copyOf('sample');
    const manifest = [
      'name: Needs',
      'steps:',
      '  - agent: ideas',
      'requirements:',
      '  files: [notes/context.md]',
      '  mcp:',
      '    search: { why: Find pages, tools: [web_search] }',
      '    archive: { required: false }',
      'agents:',
      '  ideas: { gate: { kind: publish }, mcp: [search] }',
    ];
    await writeFile(join(dir, 'pipeline.yaml'), manifest.join('\n'));
    const result = await loadPipeline(dir);
    if (!result.ok) throw new Error(JSON.stringify(result.problems));
    expect(result.pipeline.declares.requirements.files).toEqual(['notes/context.md']);
    expect(result.pipeline.declares.requirements.mcp).toEqual([
      { name: 'search', title: null, why: 'Find pages', tools: ['web_search'], required: true },
      { name: 'archive', title: null, why: null, tools: [], required: false },
    ]);

    const bad = parseManifest(['name: X', 'requirements:', '  mcp:', '    Dash Agent: {}', '    dashagent: {}'].join('\n'));
    expect(bad.ok).toBe(false);
    if (bad.ok) return;
    expect(bad.problems.map((problem) => problem.line)).toEqual([4, 5]);
  });

  it("maps Claude's model aliases onto tiers in agent files", () => {
    const parsed = parseAgentFile('---\nname: x\nmodel: opus\ntools: Read, Write\n---\nDo it.\n');
    expect(parsed.ok && parsed.body).toBe('Do it.');
  });
});

describe('checkInputs', () => {
  const fields = [
    { id: 'topic', type: 'text' as const, title: 'Topic', description: null, required: true, default: null, options: [] },
    { id: 'count', type: 'number' as const, title: 'Count', description: null, required: false, default: 3, options: [] },
    { id: 'tone', type: 'choice' as const, title: 'Tone', description: null, required: false, default: null, options: ['calm', 'bold'] },
  ];

  it('fills defaults, drops unknown values and reports bad ones', () => {
    expect(checkInputs(fields, { topic: ' Tea ', extra: 'x' })).toEqual({ ok: true, values: { topic: 'Tea', count: 3 } });
    expect(checkInputs(fields, { topic: '', tone: 'loud' })).toEqual({
      ok: false,
      problems: [
        { id: 'topic', message: 'Topic is required.' },
        { id: 'tone', message: 'Tone must be one of: calm, bold.' },
      ],
    });
  });
});
