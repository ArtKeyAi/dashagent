import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Compiler } from '@halfdesk/host';
import type { ChangedPath } from '@halfdesk/types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { previewBundle } from './preview';
import { createReview, decideReview, previewDir, type FileEdit } from './reviews';

let base: string;
let folder: string;
let compiles: number;
const deps = () => ({ dataDir: join(base, 'data'), emit: () => {} });

/** Builds App.tsx's text as the script; one with BROKEN in it fails at line 2. */
const compiler: Compiler = {
  id: 'fake',
  async compile({ files }) {
    compiles += 1;
    const app = files.find((file) => file.path === 'dashboard/App.tsx')!.text;
    if (app.includes('BROKEN')) return { ok: false, script: null, problems: [{ file: 'dashboard/App.tsx', line: 2, message: 'Unexpected token' }], warnings: [] };
    return { ok: true, script: `/* built */ ${app}`, problems: [], warnings: [] };
  },
};

const write = (path: string, text: string) => {
  mkdirSync(dirname(join(folder, path)), { recursive: true });
  writeFileSync(join(folder, path), text);
};

const review = (files: Array<{ path: string; change: ChangedPath['change']; after: string | null }>) =>
  createReview(deps(), {
    suiteId: 'pipe0001',
    source: 'job',
    summary: 'Added a Tax tab to Reports',
    safety: [],
    files: files.map(({ path, change, after }): FileEdit => {
      const now = join(folder, path);
      return { path, change, before: existsSync(now) ? readFileSync(now) : null, after: after === null ? null : Buffer.from(after) };
    }),
  });

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'dash-preview-'));
  folder = join(base, 'suite');
  compiles = 0;
  write('dashboard/App.tsx', 'export default () => "home";\n');
  write('dashboard/pages/Reports.tsx', 'export const Reports = () => "pnl";\n');
});
afterEach(() => rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

describe('a waiting change’s preview', () => {
  it('builds the change over the dashboard without touching the folder, reuses it, and goes once decided', async () => {
    const waiting = review([{ path: 'dashboard/App.tsx', change: 'modified', after: 'export default () => "tax tab";\n' }]);
    const first = await previewBundle(deps().dataDir, waiting, folder, compiler);
    expect(first.script).toContain('"tax tab"');
    expect(readFileSync(join(folder, 'dashboard/App.tsx'), 'utf8')).toContain('"home"');

    // The same dashboard and change: the build is reused. A new file in the dashboard builds it again, over that.
    expect(await previewBundle(deps().dataDir, waiting, folder, compiler)).toEqual(first);
    expect(compiles).toBe(1);
    write('dashboard/pages/Tax.tsx', 'export const Tax = () => null;\n');
    expect((await previewBundle(deps().dataDir, waiting, folder, compiler)).buildId).not.toBe(first.buildId);
    expect(compiles).toBe(2);
    expect(existsSync(previewDir(deps().dataDir, waiting))).toBe(true);

    const decided = decideReview(deps(), waiting, 'discarded', null);
    expect(existsSync(previewDir(deps().dataDir, waiting))).toBe(false);
    await expect(previewBundle(deps().dataDir, decided, folder, compiler)).rejects.toThrow('This change was discarded already');
  });

  it('refuses a change outside the dashboard, and says why a change doesn’t build', async () => {
    const yaml = review([{ path: 'suite.yaml', change: 'added', after: 'name: Finance Desk\n' }]);
    await expect(previewBundle(deps().dataDir, yaml, folder, compiler)).rejects.toThrow("doesn't touch the dashboard");

    const broken = review([{ path: 'dashboard/App.tsx', change: 'modified', after: 'export default () => null;\nBROKEN\n' }]);
    await expect(previewBundle(deps().dataDir, broken, folder, compiler)).rejects.toThrow("The proposed dashboard doesn't build: dashboard/App.tsx:2: Unexpected token");
  });
});
