import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { DashboardFile } from '@dashagent/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withFields } from '.';
import { changedPath, createBatcher } from './watch';

let base: string;
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'dash-files-'));
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function write(folder: string, files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
}

describe('the folder watcher', () => {
  it('ignores the app and tool folders, and stops when the folder itself goes', () => {
    expect(changedPath('posts\\a\\post.md')).toBe('posts/a/post.md');
    expect(changedPath('.git\\index')).toBeNull();
    expect(changedPath('node_modules/x/y.js')).toBeNull();
    expect(changedPath('.dashagent/context/notes.md')).toBeNull();
    expect(changedPath(null)).toBeNull();
    expect(changedPath('\\\\?\\C:\\suites\\blog')).toBe('gone');
  });

  it('hands over the paths once nothing changed for 300 ms', () => {
    vi.useFakeTimers();
    const flushed: string[][] = [];
    const batch = createBatcher((paths) => flushed.push(paths));
    batch.add('a.md');
    vi.advanceTimersByTime(200);
    batch.add('b.md');
    batch.add('a.md');
    vi.advanceTimersByTime(299);
    expect(flushed).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(flushed).toEqual([['a.md', 'b.md']]);
  });
});

describe('files with fields', () => {
  it('adds each document fields and leaves other files alone', async () => {
    write(base, { 'reports/a.md': '---\nscore: 3\n---\nText', 'reports/meta.json': '{ "client": "Acme" }', 'reports/b.png': 'x' });
    const files: DashboardFile[] = ['reports/a.md', 'reports/meta.json', 'reports/b.png'].map((path) => ({ path, size: 1, modifiedAt: 1 }));
    const listed = await withFields(base, files);
    expect(listed.map((file) => file.fields)).toEqual([{ score: 3, client: 'Acme' }, undefined, undefined]);
  });
});
