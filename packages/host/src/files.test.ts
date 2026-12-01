import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { DashboardFile } from '@dashagent/types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { withFields } from './files';

let base: string;
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'dash-files-'));
});
afterEach(() => {
  rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function write(folder: string, files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
}

describe('files with fields', () => {
  it('adds each document fields and leaves other files alone', async () => {
    write(base, { 'reports/a.md': '---\nscore: 3\n---\nText', 'reports/meta.json': '{ "client": "Acme" }', 'reports/b.png': 'x' });
    const files: DashboardFile[] = ['reports/a.md', 'reports/meta.json', 'reports/b.png'].map((path) => ({ path, size: 1, modifiedAt: 1 }));
    const listed = await withFields(base, files);
    expect(listed.map((file) => file.fields)).toEqual([{ score: 3, client: 'Acme' }, undefined, undefined]);
  });
});
