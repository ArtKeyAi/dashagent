import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { DashboardFile } from '@halfdesk/types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { replaceFile, withFields } from './files';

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

describe('replacing a file', () => {
  const busy = (code: string) => Object.assign(new Error(`${code}: operation not permitted, rename`), { code });

  it('tries the rename again while Windows holds the file', () => {
    write(base, { 'brand.json': 'old', 'brand.json.tmp': 'new' });
    let calls = 0;
    replaceFile(join(base, 'brand.json.tmp'), join(base, 'brand.json'), Buffer.from('new'), (from, to) => {
      calls += 1;
      if (calls < 3) throw busy(calls === 1 ? 'EPERM' : 'EBUSY');
      renameSync(from, to);
    });
    expect(calls).toBe(3);
    expect(readFileSync(join(base, 'brand.json'), 'utf8')).toBe('new');
    expect(existsSync(join(base, 'brand.json.tmp'))).toBe(false);
  });

  it('writes in place when the rename never gets through, and throws any other error', () => {
    write(base, { 'brand.json': 'old', 'brand.json.tmp': 'new' });
    replaceFile(join(base, 'brand.json.tmp'), join(base, 'brand.json'), Buffer.from('new'), () => {
      throw busy('EACCES');
    });
    expect(readFileSync(join(base, 'brand.json'), 'utf8')).toBe('new');
    expect(existsSync(join(base, 'brand.json.tmp'))).toBe(false);
    expect(() =>
      replaceFile(join(base, 'a.tmp'), join(base, 'a'), Buffer.from(''), () => {
        throw busy('ENOENT');
      }),
    ).toThrow('ENOENT');
  });
});
