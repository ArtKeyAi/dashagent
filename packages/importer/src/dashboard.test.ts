import { cp, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { copySource } from './copy';
import { detectSource } from './detect';
import { finishImport } from './finish';
import { readSource } from './read';
import { cleanTemps, FIXTURES, tempDir } from './test-helpers';

afterAll(cleanTemps);

/** A source's own `dashboard/` (M5): copied like any file, and the review says the pipeline has one. */
it('marks a pipeline that brings its own dashboard/ in the review', async () => {
  const dir = await tempDir();
  const source = join(dir, 'tea-notes');
  await cp(join(FIXTURES, 'dashagent-pipeline', 'tea-notes'), source, { recursive: true });
  await mkdir(join(source, 'dashboard'));
  await writeFile(join(source, 'dashboard', 'App.tsx'), "import { Page } from '@dashagent/dashboard';\nexport default () => null;\n");

  const imported = async (from: string, to: string) => {
    const copy = await copySource({ type: 'folder', path: from }, join(dir, to));
    const detected = await detectSource(join(dir, to), copy.entry);
    if (!detected.ok) throw new Error(detected.message);
    const summary = await readSource(join(dir, to), detected.detection, { name: 'tea-notes', copy });
    const result = await finishImport({ summary, draft: summary.baseline, copy, source: join(dir, to), stage: join(dir, `${to}-stage`) });
    if (!result.ok) throw new Error(result.problems.join(' '));
    return result;
  };

  const withDashboard = await imported(source, 'with');
  expect(withDashboard.review.hasDashboard).toBe(true);
  expect(withDashboard.review.files.map((file) => file.path)).toContain('dashboard/App.tsx');

  const without = await imported(join(FIXTURES, 'dashagent-pipeline', 'tea-notes'), 'without');
  expect(without.review.hasDashboard).toBe(false);
});
