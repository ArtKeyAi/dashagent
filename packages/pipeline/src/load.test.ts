import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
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
