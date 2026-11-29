import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BundleDetail, BundleItem, SuiteDetail } from '@dashagent/types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createService } from '../service';
import { defaultSettings, type SettingsStore } from '../settings';

/** The done-check: the blog example with a finished post and a half-done one, read through the service. */

const BLOG = fileURLToPath(new URL('../../../../packages/suite/examples/blog', import.meta.url));

let base: string;
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'dash-bundles-'));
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

describe('bundles through the service', () => {
  function memorySettings(): SettingsStore {
    let current = defaultSettings();
    return { get: () => current, update: async (change) => (current = change(current)) };
  }

  it('lists the blog posts with their parts, and reads one with its primary document', async () => {
    const service = createService({
      onShutdown: () => {},
      emit: () => {},
      dataDir: join(base, 'data'),
      suitesDir: join(base, 'suites'),
      settings: memorySettings(),
      keychain: { get: async () => null, set: async () => {}, delete: async () => {} },
      launchTerminal: async (command) => ({ started: false, command, error: 'test' }),
      adapters: () => [],
    });
    let id = 0;
    const call = async <T>(method: string, params: unknown): Promise<T> => {
      const response = await service.dispatch({ type: 'request', id: ++id, method, params });
      if (!response?.ok) throw new Error(response ? response.error.message : 'no response');
      return response.result as T;
    };
    try {
      const source = join(base, 'blog');
      cpSync(BLOG, source, { recursive: true });
      const suite = await call<SuiteDetail>('suites.add', { path: source });
      write(suite.folder, {
        'posts/best-shoes/request.json': '{ "keyword": "best shoes" }',
        'posts/best-shoes/01-serp.json': '{}',
        'posts/best-shoes/02-brief.json': '{}',
        'posts/best-shoes/03-draft.md': 'Draft',
        'posts/best-shoes/post.md': '## Picking running shoes\n\nText.\n',
        'posts/best-shoes/meta.json': '\uFEFF{ "title": "Best running shoes", "meta_description": "How to pick them" }',
        'posts/best-shoes/images/cover.jpg': 'jpg',
        'posts/trail/request.json': '{}',
        'posts/trail/01-serp.json': '{}',
      });
      await call('records.upsert', { suiteId: suite.id, collection: 'posts', fields: { slug: 'best-shoes', status: 'ready' } });

      const items = await call<BundleItem[]>('bundles.list', { suiteId: suite.id, name: 'posts' });
      const done = items.find((item) => item.key === 'best-shoes')!;
      expect(done.title).toBe('Best running shoes');
      expect([done.done, done.total, done.next]).toEqual([6, 6, null]);
      expect(done.parts.map((part) => [part.title, part.present])).toEqual([
        ['request.json', true],
        ['Research', true],
        ['Brief', true],
        ['Draft', true],
        ['Post', true],
        ['Cover', true],
        ['Figures', false],
      ]);
      expect(done.row?.fields.status).toBe('ready');
      const trail = items.find((item) => item.key === 'trail')!;
      expect([trail.done, trail.next?.title]).toEqual([2, 'Brief']);

      const detail = await call<BundleDetail>('bundles.get', { suiteId: suite.id, name: 'posts', key: 'best-shoes' });
      expect(detail.primary?.body).toContain('Picking running shoes');
      expect(detail.files).toHaveLength(7);
      await expect(call('bundles.get', { suiteId: suite.id, name: 'posts', key: '..' })).rejects.toThrow(/There is no/);
    } finally {
      await service.closeAll();
    }
  });
});
