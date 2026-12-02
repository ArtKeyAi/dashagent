import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSuite } from '@halfdesk/suite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildDashboard } from './build';
import { resolveImport } from './compile';

const SEO = fileURLToPath(new URL('../../../../packages/suite/examples/seo', import.meta.url));
const CLASSES = fileURLToPath(new URL('../../../../packages/dashboard/dist/classes.json', import.meta.url));
const HOSTILE = fileURLToPath(new URL('../../../../packages/dashboard/fixtures/hostile', import.meta.url));

let base: string;
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'dash-build-'));
});
afterEach(() => {
  rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

it("builds the SEO example's hand-written dashboard with no problems and only the kit's classes, and the hostile fixture's", async () => {
  const classes = existsSync(CLASSES) ? new Set(JSON.parse(readFileSync(CLASSES, 'utf8')) as string[]) : null;
  const built = await buildDashboard(SEO, undefined, classes);
  expect(built.problems).toEqual([]);
  expect(built.warnings).toEqual([]);
  expect(built.ok).toBe(true);
  // The hostile fixture's probes need its publish-gated action and reserved key: it loads, and its dashboard builds.
  const loaded = await loadSuite(HOSTILE);
  expect(loaded.ok && loaded.suite.actions.map((action) => [action.name, action.gate?.kind ?? null, action.keys])).toEqual([
    ['publish', 'publish', ['SINK_TOKEN']],
    ['print-key', null, []],
  ]);
  expect((await buildDashboard(HOSTILE, undefined, null)).problems).toEqual([]);
}, 60_000);

describe('the esbuild compiler', () => {
  it('takes the kit under its name from before the rename to Halfdesk', () => {
    expect(resolveImport(new Map(), '@dashagent/dashboard', 'dashboard/App.tsx')).toEqual({ runtime: '@halfdesk/dashboard' });
  });

  it('compiles a two-file dashboard into one script on the runtime globals, and refuses other imports with file and line', async () => {
    const folder = join(base, 'compiled');
    const write = (path: string, text: string) => {
      mkdirSync(dirname(join(folder, path)), { recursive: true });
      writeFileSync(join(folder, path), text);
    };
    write(
      'dashboard/App.tsx',
      [
        "import { useState } from 'react';",
        "import { Page } from '@halfdesk/dashboard';",
        "import { label } from './parts/label';",
        'export default function App() {',
        '  const [runs] = useState(3);',
        '  return <Page title={label(runs)} />;',
        '}',
        '',
      ].join('\n'),
    );
    write('dashboard/parts/label.ts', 'export const label = (runs: number): string => `Runs: ${runs}`;\n');
    const built = await buildDashboard(folder, undefined, null);
    expect(built.problems).toEqual([]);
    expect(built.ok).toBe(true);

    // Run the script as the frame would: the runtime's modules on window.__halfdesk, then mount.
    let mounted: unknown = null;
    const rendered: unknown[] = [];
    const window = {
      __halfdesk: {
        modules: {
          react: { useState: (value: unknown) => [value, () => {}] },
          'react/jsx-runtime': { jsx: (type: unknown, props: unknown) => rendered.push({ type, props }) },
          '@halfdesk/dashboard': { Page: 'Page' },
        },
        mount: (app: unknown) => (mounted = app),
      },
    };
    new Function('window', built.script!)(window);
    expect(typeof mounted).toBe('function');
    (mounted as () => void)();
    expect(rendered).toEqual([{ type: 'Page', props: { title: 'Runs: 3' } }]);

    write(
      'dashboard/App.tsx',
      ["import { useState } from 'react';", "import _ from 'lodash';", "import secrets from '../agents/ideas.md';", "const fs = require('fs');", 'export default () => [_, secrets, fs];', ''].join('\n'),
    );
    const refused = await buildDashboard(folder, undefined, null);
    expect(refused.ok).toBe(false);
    expect(refused.problems).toEqual(
      expect.arrayContaining([
        { file: 'dashboard/App.tsx', line: 2, message: expect.stringContaining('"lodash" can\'t be imported') },
        { file: 'dashboard/App.tsx', line: 3, message: expect.stringContaining('is outside dashboard/') },
        { file: 'dashboard/App.tsx', line: 4, message: expect.stringContaining('"fs" can\'t be imported') },
      ]),
    );
  }, 60_000);
});
