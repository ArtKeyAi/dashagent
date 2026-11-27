import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadPipeline } from './load';

/** M6b: `role:` and `model:` hints for smart model choosing, on steps, subagent policies, free workflows and agent files. */

const temps: string[] = [];

async function folderWith(yaml: string[], agents: Record<string, string> = {}): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dashagent-m6b-hints-'));
  temps.push(dir);
  await mkdir(join(dir, 'agents'));
  await mkdir(join(dir, 'scripts'));
  await writeFile(join(dir, 'scripts', 'count.mjs'), 'console.log(1);\n');
  for (const name of ['writer', 'tagger']) {
    await writeFile(join(dir, 'agents', `${name}.md`), agents[name] ?? `---\ndescription: The ${name}.\n---\nDo the work.\n`);
  }
  await writeFile(join(dir, 'pipeline.yaml'), yaml.join('\n'));
  return dir;
}

afterEach(async () => {
  await Promise.all(temps.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('role and model hints', () => {
  it('load from the step, else the agent file, and from policies and free workflows', async () => {
    const folder = await folderWith(
      [
        'name: Hints',
        'steps:',
        '  - agent: writer',
        '    role: writing',
        '    model: sonnet',
        '  - agent: tagger',
        'agents:',
        '  writer: { role: writing, model: gpt-6-sol }',
        'workflows:',
        '  free:',
        '    instructions: Tag everything.',
        '    agents: [tagger]',
        '    model: haiku',
      ],
      { tagger: '---\ndescription: Tags rows.\nrole: extraction\nmodel: flash\n---\nTag.\n' },
    );
    const result = await loadPipeline(folder);
    if (!result.ok) throw new Error(JSON.stringify(result.problems));
    const { pipeline } = result;
    expect(pipeline.steps.map((step) => [step.id, step.role, step.model])).toEqual([
      ['writer', 'writing', 'sonnet'],
      ['tagger', 'extraction', 'flash'],
    ]);
    expect(pipeline.agentPolicies).toEqual([expect.objectContaining({ agent: 'writer', role: 'writing', model: 'gpt-6-sol' })]);
    expect(pipeline.workflows.find((workflow) => workflow.id === 'free')?.model).toBe('haiku');
  });

  it('report a bad role with its file and line', async () => {
    const result = await loadPipeline(await folderWith(['name: Bad', 'steps:', '  - agent: writer', '    role: poetry']));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.problems).toEqual([expect.objectContaining({ file: 'pipeline.yaml', line: 4 })]);
  });

  it('refuse a model or role on a script step, and a model on a steps workflow', async () => {
    const script = await loadPipeline(await folderWith(['name: Script', 'steps:', '  - script: scripts/count.mjs', '    model: haiku']));
    expect(script.ok).toBe(false);
    if (!script.ok) expect(script.problems.map((problem) => problem.message).join(' ')).toContain('A script step has no model.');
    const workflow = await loadPipeline(
      await folderWith(['name: Workflow', 'workflows:', '  fixed:', '    model: haiku', '    steps:', '      - agent: writer']),
    );
    expect(workflow.ok).toBe(false);
    if (!workflow.ok) expect(workflow.problems.map((problem) => problem.message).join(' ')).toContain('belong to a free workflow');
  });

  it('report a bad role in an agent file with the file', async () => {
    const result = await loadPipeline(
      await folderWith(['name: Front', 'steps:', '  - agent: writer'], { writer: '---\ndescription: Writes.\nrole: poetry\n---\nWrite.\n' }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.problems[0]?.file).toBe('agents/writer.md');
  });
});
