import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { InputField } from '@dashagent/types';
import { afterEach, describe, expect, it } from 'vitest';
import { loadSuite } from '../load';
import { parameterValues, readAppFiles, splitFrontMatter, withManifestParameters, withParameterValues } from './app-files';
import { orchestratorPrompt, subagentPrompt, taskPrompt } from './prompt';
import { RunRecord } from './records';

const examples = join(import.meta.dirname, '..', '..', 'examples');
const temps: string[] = [];
afterEach(() => temps.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const field = (id: string, type: InputField['type'], extra: Partial<InputField> = {}): InputField => ({
  id,
  type,
  title: id[0]!.toUpperCase() + id.slice(1),
  description: null,
  required: false,
  default: null,
  options: [],
  ...extra,
});
const parameters = [field('tone', 'choice', { options: ['Calm', 'Bold'], default: 'Calm' }), field('length', 'number', { default: 800 })];

async function sampleWith(files: Record<string, string>) {
  const folder = mkdtempSync(join(tmpdir(), 'dash-app-files-'));
  temps.push(folder);
  cpSync(join(examples, 'sample'), folder, { recursive: true });
  for (const [path, text] of Object.entries(files)) writeFileSync(join(folder, path), text);
  const loaded = await loadSuite(folder);
  if (!loaded.ok) throw new Error('example failed to load');
  return { folder, suite: { ...loaded.suite, declares: { ...loaded.suite.declares, parameters } } };
}

describe('rules.md and preferences.md', () => {
  it("reach the subagent, orchestrator and task prompts after AGENTS.md, with the parameter values", async () => {
    const { folder, suite } = await sampleWith({
      'rules.md': '- Never use the word "delve".\n',
      'preferences.md': '---\ntone: Bold\nlength: nope\n---\nWrite for busy founders.\n',
    });
    const appFiles = readAppFiles(folder);
    const prompt = subagentPrompt({ suite, agent: suite.agents[0]!, inputs: {}, fields: [], thread: [], message: 'Go.', appFiles });
    const rules = prompt.indexOf('## Learned rules (rules.md)');
    expect(prompt.indexOf('## Suite rules')).toBeLessThan(rules);
    expect(prompt).toContain('- Never use the word "delve".');
    // The body, then the values: an invalid one falls back to its default. The front matter itself stays out.
    expect(prompt).toContain("## The user's preferences (preferences.md)\n\nWrite for busy founders.\n\nCurrent settings:\n- Tone: Bold\n- Length: 800");
    expect(prompt).not.toContain('length: nope');
    expect(prompt.indexOf('## Your instructions')).toBeGreaterThan(rules);

    const coordinator = orchestratorPrompt({ suite, title: 'T', instruction: 'P', agents: [], inputs: {}, fields: [], turns: { used: 0, limit: 20 }, appFiles });
    expect(coordinator).toContain('- Never use the word "delve".');
    expect(coordinator).toContain('Write for busy founders.');

    const task = taskPrompt({ suite, task: { title: 'Find topics', prompt: 'List five topics.' }, appFiles });
    expect(task).toContain('## Suite rules');
    expect(task).toContain('Write for busy founders.');
    expect(task.indexOf('## Your task: Find topics\n\nList five topics.')).toBeGreaterThan(task.indexOf('## Learned rules'));
    expect(task).toContain('RESULT: ok - ');
  });

  it('skips missing or empty files', async () => {
    const { folder, suite } = await sampleWith({ 'rules.md': '  \n' });
    const appFiles = readAppFiles(folder);
    expect(appFiles).toEqual({ rules: null, preferences: null });
    const task = taskPrompt({ suite, task: { title: 'T', prompt: 'P' }, appFiles });
    expect(task).not.toContain('Learned rules');
    expect(task).not.toContain('preferences.md');
  });
});

describe('parameter values in the front matter', () => {
  it('reads values with defaults, and writes them without touching the body', () => {
    expect(parameterValues(parameters, { tone: 'Loud', extra: 1 })).toEqual({ tone: 'Calm', length: 800 });

    const body = '# Your preferences\r\n\r\nKeep it calm.\r\n';
    const created = withParameterValues(body, { tone: 'Bold' });
    expect(created).toBe(`---\ntone: Bold\n---\n${body}`);
    const updated = withParameterValues(`---\n# kept\ntone: Bold\nother: 1\n---\n${body}`, { tone: 'Calm', length: 1200 });
    expect(splitFrontMatter(updated).body).toBe(body);
    expect(updated).toContain('# kept');
    expect(updated).toContain('other: 1');
    expect(updated).toContain('length: 1200');
    expect(updated).toContain('tone: Calm');
    expect(withParameterValues('---\n- not a map\n---\nx', { tone: 'Bold' })).toBe('---\ntone: Bold\n---\nx');
    // No parameters: no front matter at all, not `{}`. A file that has one already still reads.
    expect(withParameterValues(body, {})).toBe(body);
    expect(withParameterValues(`---\n{}\n---\n${body}`, {})).toBe(body);
    expect(splitFrontMatter(`---\n{}\n---\n${body}`).body).toBe(body);
  });
});

describe('parameters in suite.yaml', () => {
  it('writes only the parameters: block, so comments, key order and formatting stay', () => {
    const text = [
      '# A comment at the top.',
      'name: Sample suite',
      'description: A description long enough that re-printing the whole document would fold it onto a second line, which it must not.',
      'steps:',
      '  - agent: ideas # why this step',
      '    outputs: [notes/ideas.md]',
      '# About the inputs.',
      'inputs:',
      '  topic: { type: text, title: Topic }',
      '',
    ].join('\n');
    const tone = { tone: { type: 'choice', title: 'Tone', default: 'calm', options: ['calm', 'bold'] } };
    const added = withManifestParameters(text, tone);
    expect(added.startsWith(text)).toBe(true);
    expect(added.slice(text.length)).toBe('parameters:\n  tone:\n    type: choice\n    title: Tone\n    default: calm\n    options:\n      - calm\n      - bold\n');

    // Replacing it in the middle of the file keeps what follows, comment included.
    const middle = text.replace('# About the inputs.', 'parameters:\n  old: { type: text, title: Old }\n# About the inputs.');
    const replaced = withManifestParameters(middle, tone);
    expect(replaced).toBe(text.replace('# About the inputs.', `${added.slice(text.length)}# About the inputs.`));

    expect(withManifestParameters(added, {})).toBe(text);
    expect(withManifestParameters(text.replace(/\n/g, '\r\n'), tone)).toBe(added.replace(/\n/g, '\r\n'));
  });
});
