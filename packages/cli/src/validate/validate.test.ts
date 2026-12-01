import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { assets } from '../assets';
import type { Problem } from '../problems';
import { findProject } from '../project';
import { suiteFiles, tempDir, writeFiles } from '../test-helpers';
import { validateSuite } from '.';

/** Each check on a tiny suite with one seeded problem: found, with its file, line and a fix. */

async function check(files: Record<string, string | Uint8Array>, dashboard = false): Promise<Problem[]> {
  const dir = writeFiles(tempDir(), files);
  return (await validateSuite(findProject(dir, '.'), { dashboard })).problems;
}

const find = (problems: Problem[], check: Problem['check'], text: string) => problems.find((problem) => problem.check === check && problem.message.includes(text));

describe('validate', () => {
  it('passes a suite that loads', async () => {
    expect(await check(suiteFiles())).toEqual([]);
  });

  it('manifest: says why the app would send the folder to an import agent, with the key and its line', async () => {
    const problems = await check(suiteFiles({ 'suite.yaml': 'name: Tiny\ncolour: blue\n' }));
    const detection = find(problems, 'manifest', "wouldn't import this folder");
    expect(detection).toMatchObject({ severity: 'error', file: 'suite.yaml', line: 2 });
    expect(detection?.message).toContain('"colour"');
    expect(detection?.fix).toContain('colour');
    expect(find(problems, 'manifest', 'Unknown key "colour"')).toMatchObject({ line: 2 });

    const noManifest = await check({ 'AGENTS.md': '# Tiny\n' });
    expect(find(noManifest, 'manifest', "there's no suite.yaml")).toMatchObject({ file: '.', severity: 'error' });
  });

  it("files: an action's missing script, and a missing required file", async () => {
    const yaml = (suiteFiles()['suite.yaml'] as string).replace('scripts/tidy.mjs', 'scripts/gone.mjs') + 'requirements:\n  files: [brand.md]\n';
    const problems = await check(suiteFiles({ 'suite.yaml': yaml }));
    expect(find(problems, 'files', 'There is no scripts/gone.mjs')).toMatchObject({ severity: 'error', file: 'suite.yaml', line: 10 });
    expect(find(problems, 'files', 'There is no scripts/gone.mjs')?.fix).toContain('scripts/gone.mjs');
    expect(find(problems, 'files', 'brand.md')).toMatchObject({ severity: 'warning', line: 13 });
  });

  it("actions: JavaScript that doesn't parse, and {{record.x}} naming no field", async () => {
    const yaml = (suiteFiles()['suite.yaml'] as string).replace('    quick: true', "    quick: true\n    args: ['{{record.size}}']");
    const problems = await check(suiteFiles({ 'suite.yaml': yaml, 'scripts/tidy.mjs': 'const ok = 1;\nconst broken = ;\n' }));
    expect(find(problems, 'actions', "doesn't parse")).toMatchObject({ severity: 'error', file: 'scripts/tidy.mjs', line: 2 });
    const record = find(problems, 'actions', '{{record.size}}');
    expect(record).toMatchObject({ severity: 'error', file: 'suite.yaml', line: 12 });
    expect(record?.fix).toContain('title');
  });

  it('safety: a gated quick action, and key headers the suite does not declare or send to an undeclared host', async () => {
    const yaml = (suiteFiles()['suite.yaml'] as string).replace('    quick: true', '    quick: true\n    gate: { kind: send }');
    const app = [
      "import { netFetch } from '@dashagent/dashboard';",
      'export default function App() {',
      '  void netFetch({',
      "    url: 'https://api.example.com/v1/items',",
      "    keyHeaders: [{ header: 'Authorization', key: 'API_TOKEN', format: 'Bearer {key}' }],",
      '  });',
      '  return null;',
      '}',
      '',
    ].join('\n');
    expect(find(await check(suiteFiles({ 'suite.yaml': yaml })), 'safety', "can't be gated")).toMatchObject({ severity: 'error', file: 'suite.yaml', line: 11 });
    const problems = await check(suiteFiles({ 'dashboard/App.tsx': app }));
    expect(find(problems, 'safety', 'API_TOKEN')).toMatchObject({ severity: 'warning', file: 'dashboard/App.tsx', line: 5 });
    expect(find(problems, 'safety', 'api.example.com')?.fix).toContain('domains:');
  });

  it('secrets: a literal key in a packed file, with its line and never its value', async () => {
    // Built here, so no secret-shaped text is committed.
    const token = `sk-${'a1B2'.repeat(8)}`;
    const config = JSON.stringify({ service: { url: 'https://api.example.com', headers: { Authorization: `Bearer ${token}` } } }, null, 2);
    const problems = await check(suiteFiles({ 'config/service.json': config, 'data/notes/edits-2026-12-01.jsonl': `{"note": "${token}"}\n` }));
    const secret = find(problems, 'secrets', 'literal secret');
    expect(secret).toMatchObject({ severity: 'error', file: 'config/service.json', line: 5 });
    expect(secret?.fix).toContain('keys:');
    expect(JSON.stringify(problems)).not.toContain(token);
    // Data files aren't packed, so they aren't scanned.
    expect(problems.filter((problem) => problem.check === 'secrets')).toHaveLength(1);
  });

  it('package: a file over 5 MB', async () => {
    const problems = await check(suiteFiles({ 'assets/big.bin': new Uint8Array(5 * 1024 * 1024 + 1) }));
    expect(find(problems, 'package', '5 MB')).toMatchObject({ severity: 'error', file: 'assets/big.bin' });
  });

  it.skipIf(!existsSync(join(assets.sdk, 'tsconfig.check.json')))(
    "types, build and styles: the app's type check, its build and the kit's classes",
    async () => {
      const app = [
        "import { Page, Pages, RunPanel } from '@dashagent/dashboard';",
        "import { Extra } from './pages/Extra';",
        'export default function App() {',
        '  const count: number = "three";',
        '  return (',
        '    <>',
        '      <Pages pages={[{ id: "home", title: "Home", content: <Page title="Home"><div className="flex glow-neon">{count}</div><Extra /></Page> }]} />',
        '      <RunPanel />',
        '    </>',
        '  );',
        '}',
        '',
      ].join('\n');
      const extra = "import lodash from 'lodash';\nexport const Extra = () => <p>{String(lodash)}</p>;\n";
      const problems = await check(suiteFiles({ 'dashboard/App.tsx': app, 'dashboard/pages/Extra.tsx': extra }), true);
      expect(problems.find((problem) => problem.check === 'types' && problem.file === 'dashboard/App.tsx')).toMatchObject({ severity: 'error', line: 4 });
      expect(problems.find((problem) => problem.check === 'types' && problem.file === 'dashboard/App.tsx')?.column).toBeGreaterThan(0);
      expect(find(problems, 'build', 'lodash')).toMatchObject({ severity: 'error', file: 'dashboard/pages/Extra.tsx', line: 1 });
      expect(find(problems, 'styles', 'glow-neon')).toMatchObject({ severity: 'warning', file: 'dashboard/App.tsx', line: 7 });
    },
    60_000,
  );
});
