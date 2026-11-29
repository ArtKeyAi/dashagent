import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { RecordRow } from '@dashagent/types';
import { afterEach, describe, expect, it } from 'vitest';
import { readDocument } from '../documents';
import type { BundleSpec } from '../load';
import { bundleItem, dataPaths, listBundle } from '.';

const temps: string[] = [];

async function folderWith(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dashagent-bundles-'));
  temps.push(dir);
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), text);
  }
  return dir;
}

afterEach(async () => {
  await Promise.all(temps.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const posts: BundleSpec = {
  name: 'posts',
  title: 'Posts',
  description: null,
  path: 'posts/{slug}',
  key: 'slug',
  primary: 'post.md',
  meta: 'meta.json',
  collection: 'posts',
  parts: [
    { file: 'request.json', title: 'request.json', optional: false, by: null },
    { file: '01-serp.json', title: 'Research', optional: false, by: 'research' },
    { file: 'post.md', title: 'Post', optional: false, by: 'polish' },
    { file: 'images/fig-*.webp', title: 'Figures', optional: true, by: null },
    { file: 'images/**', title: 'Images', optional: false, by: null },
  ],
};

describe('readDocument', () => {
  it('splits the frontmatter and merges meta.json over it, BOM and all', async () => {
    const folder = await folderWith({
      'posts/a/post.md': '﻿---\ntitle: From frontmatter\ntags: [a, b]\n---\n# Heading\n\nBody.\n',
      'posts/a/meta.json': '﻿{ "title": "From meta", "meta_title": "Meta" }',
    });
    const doc = await readDocument(folder, 'posts/a/post.md');
    expect(doc.fields).toEqual({ title: 'From meta', tags: ['a', 'b'], meta_title: 'Meta' });
    expect(doc.body).toBe('# Heading\n\nBody.\n');
    expect(doc.truncated).toBe(false);
  });

  it('reads a half-written sidecar or broken YAML as no fields, cuts at maxBytes, and stays inside the folder', async () => {
    const folder = await folderWith({ 'notes.md': '---\ntitle: [oops\n---\nText that goes on', 'notes.meta.json': '{ "title": ' });
    const doc = await readDocument(folder, 'notes.md', 25);
    expect(doc.fields).toEqual({});
    expect(doc.truncated).toBe(true);
    await expect(readDocument(folder, '../outside.md')).rejects.toThrow(/inside the suite folder/);
  });
});

describe('bundles', () => {
  it('works out parts, globs, completeness, the next part and the title', async () => {
    const folder = await folderWith({
      'posts/half/request.json': '{}',
      'posts/half/images/fig-1.webp': 'x',
      'posts/done/request.json': '{}',
      'posts/done/01-serp.json': '{}',
      'posts/done/post.md': '---\nkeyword: shoes\n---\n## Best running shoes\n',
      'posts/done/meta.json': '{ "meta_title": "Shoes" }',
      'posts/done/images/cover.jpg': 'x',
      'posts/.hidden/post.md': '# Not an item',
    });
    const rows: RecordRow[] = [{ id: 'done', fields: { slug: 'done', title: 'Row title' }, createdAt: 1, updatedAt: 1, by: { kind: 'user', runId: null, stepId: null } }];
    const items = await listBundle(folder, posts, rows);
    expect(items.map((item) => item.key).sort()).toEqual(['done', 'half']);

    const half = items.find((item) => item.key === 'half')!;
    expect(half.parts.map((part) => part.present)).toEqual([true, false, false, true, true]);
    expect(half.parts[3]!.matches).toEqual(['posts/half/images/fig-1.webp']);
    expect([half.done, half.total, half.next?.title]).toEqual([2, 4, 'Research']);
    expect(half.title).toBeNull();
    expect(half.row).toBeNull();

    const done = items.find((item) => item.key === 'done')!;
    expect([done.done, done.total, done.next]).toEqual([4, 4, null]);
    expect(done.fields).toEqual({ keyword: 'shoes', meta_title: 'Shoes' });
    expect(done.title).toBe('Shoes');
    expect(done.row?.fields.title).toBe('Row title');

    const detail = await bundleItem(folder, posts, 'done', rows);
    expect(detail.primary?.body).toBe('## Best running shoes\n');
    expect(detail.files.map((file) => file.path)).toContain('posts/done/images/cover.jpg');
    await expect(bundleItem(folder, posts, '../done')).rejects.toThrow(/There is no/);
  });

  it('names a suite data as globs', () => {
    expect(dataPaths({ bundles: [posts], outputs: ['reports/**', 'tracking.md'], collections: [{ name: 'posts', title: 'Posts', description: null, key: 'slug', fields: [] }] })).toEqual([
      'data/**',
      'posts/*/**',
      'reports/**',
      'tracking.md',
    ]);
    expect(dataPaths({ bundles: [], outputs: [], collections: [] })).toEqual([]);
  });
});
