import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NO_DECLARES } from '@dashagent/pipeline';
import { afterEach, expect, it } from 'vitest';
import { preamble } from './prompts';

let folder: string | null = null;
afterEach(() => {
  if (folder) rmSync(folder, { recursive: true, force: true });
  folder = null;
});

it("gives a pipeline's chat its learned rules and preferences, and leaves them out when the files are missing", () => {
  folder = mkdtempSync(join(tmpdir(), 'dash-chat-prompt-'));
  const parameters = [{ id: 'tone', type: 'choice' as const, title: 'Tone', description: null, required: false, default: 'Calm', options: ['Calm', 'Bold'] }];
  const pipeline = { id: 'pipe0001', name: 'Blog', folder, declares: { ...NO_DECLARES, parameters } };

  expect(preamble(pipeline)).not.toContain('rules.md');
  writeFileSync(join(folder, 'rules.md'), '- Never publish on Fridays.\n');
  writeFileSync(join(folder, 'preferences.md'), '---\ntone: Bold\n---\nShort posts, plain words.\n');
  const text = preamble(pipeline);
  expect(text).toContain('## Learned rules (rules.md)');
  expect(text).toContain('- Never publish on Fridays.');
  expect(text).toContain("## The user's preferences (preferences.md)\n\nShort posts, plain words.\n\nCurrent settings:\n- Tone: Bold");
  expect(text).toContain("instead of editing this pipeline's files yourself");
  expect(preamble(null)).not.toContain('preferences');
  expect(preamble(null)).not.toContain('editing this pipeline');
});

it('has both chats start workflows and tasks as runs, use the records tools, and leave always-ask approvals to the user', () => {
  const pipeline = { id: 'pipe0001', name: 'Blog', folder: tmpdir(), declares: NO_DECLARES };
  expect(preamble(pipeline)).toContain("Start this pipeline's workflows (runs_start) and ad-hoc tasks (runs_task");
  expect(preamble(pipeline)).toContain('[From the dashboard] come from');
  expect(preamble(null)).toContain("Start a pipeline's workflows (runs_start)");
  expect(preamble(null)).toContain('records_ tools');
  expect(preamble(null)).toContain("point them to the app's approval sheet");
  expect(preamble(null)).not.toContain('[From the dashboard]');
});

it('gives both chats the app-wide context, and a pipeline chat its pipeline context but no step context', () => {
  const bundle = (notes: string) => ({ notes, items: [] });
  const context = { app: bundle('APP note.'), pipeline: bundle('PIPELINE note.'), steps: { draft: bundle('STEP note.') } };
  const appChat = preamble(null, {}, { ...context, pipeline: null, steps: {} });
  expect(appChat).toContain('## Context');
  expect(appChat).toContain('APP note.');
  expect(appChat).toContain('context_get');
  const pipelineChat = preamble({ id: 'pipe0001', name: 'Blog', folder: tmpdir(), declares: NO_DECLARES }, {}, context);
  expect(pipelineChat).toContain('APP note.');
  expect(pipelineChat).toContain('PIPELINE note.');
  expect(pipelineChat).not.toContain('STEP note.');
});
