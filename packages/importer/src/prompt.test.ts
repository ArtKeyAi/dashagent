import { afterAll, expect, it } from 'vitest';
import { importPrompt } from './prompt';
import { cleanTemps, importCase } from './test-helpers';

afterAll(cleanTemps);

it('builds the import prompt from the summary, the baseline and the main files, within its budget', async () => {
  const imported = await importCase('folder-project', { source: 'field-notes', feed: 'folder' });
  const prompt = await importPrompt(imported.root, imported.summary, { copy: imported.copy });
  expect(prompt).toContain('import_submit');
  expect(prompt).toContain('## Baseline draft');
  expect(prompt).toContain('### AGENTS.md');
  expect(prompt).toContain('### .claude/agents/researcher.md');
  expect(prompt).toContain('.codex/agents/fact-checker.toml (');
  expect(prompt.length).toBeLessThan(75_000);

  const small = await importPrompt(imported.root, imported.summary, { budget: 600 });
  expect(small).toContain('### AGENTS.md');
  expect(small).not.toContain('### .claude/agents/writer.md');
});
