import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadSuite } from './load';

/** M6b: `role:` and `model:` hints for smart model choosing, on subagent policies, workflows and agent files. */

const temps: string[] = [];

async function folderWith(yaml: string[], agents: Record<string, string> = {}): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dashagent-m6b-hints-'));
  temps.push(dir);
  await mkdir(join(dir, 'agents'));
  await writeFile(join(dir, 'AGENTS.md'), '# Hints\n');
  for (const name of ['writer', 'tagger']) {
    await writeFile(join(dir, 'agents', `${name}.md`), agents[name] ?? `---\ndescription: The ${name}.\n---\nDo the work.\n`);
  }
  await writeFile(join(dir, 'suite.yaml'), yaml.join('\n'));
  return dir;
}

afterEach(async () => {
  await Promise.all(temps.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('role and model hints', () => {
  it('load from policies, agent files and workflows', async () => {
    const folder = await folderWith(
      ['name: Hints', 'agents:', '  writer: { role: writing, model: gpt-6-sol }', 'workflows:', '  tag:', '    instructions: Tag everything.', '    agents: [tagger]', '    model: haiku'],
      { tagger: '---\ndescription: Tags rows.\nrole: extraction\nmodel: flash\n---\nTag.\n' },
    );
    const result = await loadSuite(folder);
    if (!result.ok) throw new Error(JSON.stringify(result.problems));
    const { suite } = result;
    expect(suite.agentPolicies).toEqual([expect.objectContaining({ agent: 'writer', role: 'writing', model: 'gpt-6-sol' })]);
    expect(suite.agents.find((agent) => agent.name === 'tagger')).toMatchObject({ role: 'extraction', model: 'flash' });
    expect(suite.workflows.find((workflow) => workflow.id === 'tag')?.model).toBe('haiku');
  });

  it('report a bad role with its file and line', async () => {
    const result = await loadSuite(await folderWith(['name: Bad', 'agents:', '  writer:', '    role: poetry']));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.problems).toEqual([expect.objectContaining({ file: 'suite.yaml', line: 4 })]);
  });

  it('report a bad role in an agent file with the file', async () => {
    const result = await loadSuite(await folderWith(['name: Front'], { writer: '---\ndescription: Writes.\nrole: poetry\n---\nWrite.\n' }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.problems[0]?.file).toBe('agents/writer.md');
  });
});
