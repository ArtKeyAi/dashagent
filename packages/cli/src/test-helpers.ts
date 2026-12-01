import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, vi } from 'vitest';
import { main } from './main';

/** Test helpers: temp folders removed after each test, files written from a map, and `main()` with its stdout caught. */

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

export function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'dashagent-cli-'));
  made.push(dir);
  return dir;
}

export function writeFiles(root: string, files: Record<string, string | Uint8Array>): string {
  for (const [path, data] of Object.entries(files)) {
    const target = join(root, ...path.split('/'));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, data);
  }
  return root;
}

/** Runs the CLI as `dashagent <argv>` and returns its exit code and the JSON it printed (`--json` is added). */
export async function cli(argv: string[]): Promise<{ code: number; json: Record<string, unknown> }> {
  let out = '';
  const spy = vi.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => {
    out += String(chunk);
    return true;
  });
  try {
    const code = await main([...argv, '--json']);
    return { code, json: JSON.parse(out) as Record<string, unknown> };
  } finally {
    spy.mockRestore();
  }
}

/** A small suite that loads: one collection, one quick script action, AGENTS.md. Override any file. */
export function suiteFiles(extra: Record<string, string | Uint8Array> = {}): Record<string, string | Uint8Array> {
  return {
    'suite.yaml': [
      'name: Tiny',
      'version: 1.0.0',
      'collections:',
      '  notes:',
      '    key: title',
      '    fields:',
      '      title: { type: text, required: true }',
      'actions:',
      '  tidy:',
      '    run: scripts/tidy.mjs',
      '    quick: true',
      '',
    ].join('\n'),
    'AGENTS.md': '# Tiny\n\nKeep the notes tidy.\n',
    'scripts/tidy.mjs': "console.log('RESULT: tidy');\n",
    ...extra,
  };
}
