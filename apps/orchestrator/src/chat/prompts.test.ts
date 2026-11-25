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
  expect(text).toContain('use dashboards_change instead of editing the files yourself');
  expect(preamble(null)).not.toContain('preferences');
  expect(preamble(null)).not.toContain('dashboards_change');
});
