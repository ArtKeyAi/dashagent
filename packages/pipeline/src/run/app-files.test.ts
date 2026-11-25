import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { InputField } from '@dashagent/types';
import { afterEach, describe, expect, it } from 'vitest';
import { loadPipeline } from '../load';
import { parameterValues, readAppFiles, splitFrontMatter, withParameterValues } from './app-files';
import { coordinatorPrompt, stepPrompt, taskPrompt } from './prompt';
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
  const loaded = await loadPipeline(folder);
  if (!loaded.ok) throw new Error('example failed to load');
  return { folder, pipeline: { ...loaded.pipeline, declares: { ...loaded.pipeline.declares, parameters } } };
}

describe('rules.md and preferences.md', () => {
  it('reach the step, coordinator and task prompts after AGENTS.md, with the parameter values', async () => {
    const { folder, pipeline } = await sampleWith({
      'rules.md': '- Never use the word "delve".\n',
      'preferences.md': '---\ntone: Bold\nlength: nope\n---\nWrite for busy founders.\n',
    });
    const appFiles = readAppFiles(folder);
    const step = pipeline.steps[0]!;
    const prompt = stepPrompt({
      pipeline,
      runner: 'steps',
      step,
      agent: pipeline.agents.find((agent) => agent.name === step.agent)!,
      position: null,
      inputs: {},
      fields: [],
      earlier: [],
      appFiles,
    });
    const rules = prompt.indexOf('## Learned rules (rules.md)');
    expect(prompt.indexOf('## Pipeline rules')).toBeLessThan(rules);
    expect(prompt).toContain('- Never use the word "delve".');
    // The body, then the values: an invalid one falls back to its default. The front matter itself stays out.
    expect(prompt).toContain("## The user's preferences (preferences.md)\n\nWrite for busy founders.\n\nCurrent settings:\n- Tone: Bold\n- Length: 800");
    expect(prompt).not.toContain('length: nope');
    expect(prompt.indexOf('## Your instructions')).toBeGreaterThan(rules);

    const coordinator = coordinatorPrompt({ pipeline, inputs: {}, fields: [], done: [], appFiles });
    expect(coordinator).toContain('- Never use the word "delve".');
    expect(coordinator).toContain('Write for busy founders.');

    const task = taskPrompt({ pipeline, task: { title: 'Find topics', prompt: 'List five topics.' }, appFiles });
    expect(task).toContain('## Pipeline rules');
    expect(task).toContain('Write for busy founders.');
    expect(task.indexOf('## Your task: Find topics\n\nList five topics.')).toBeGreaterThan(task.indexOf('## Learned rules'));
    expect(task).toContain('RESULT: ok - ');
  });

  it('skips missing or empty files', async () => {
    const { folder, pipeline } = await sampleWith({ 'rules.md': '  \n' });
    const appFiles = readAppFiles(folder);
    expect(appFiles).toEqual({ rules: null, preferences: null });
    const task = taskPrompt({ pipeline, task: { title: 'T', prompt: 'P' }, appFiles });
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
  });
});

describe('run records', () => {
  it('reads a record from before M5 as a pipeline run', () => {
    const old = {
      version: 1,
      id: 'run00001',
      pipelineId: 'pipe0001',
      number: 1,
      status: 'completed',
      runner: 'steps',
      agentId: 'claude',
      mode: 'manual',
      alwaysAsk: true,
      inputs: {},
      startedAt: 1,
      endedAt: 2,
      plan: [],
      gates: [],
      feedback: [],
      checkpoints: { before: null, run: null, undo: null },
      error: null,
    };
    expect(RunRecord.parse(old)).toMatchObject({ kind: 'pipeline' });
    expect(RunRecord.parse({ ...old, kind: 'script', script: { path: 'scripts/a.py', args: [] } })).toMatchObject({ kind: 'script' });
  });
});
