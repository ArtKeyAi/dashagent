import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// The old name for an AI Suite, built from parts so this file doesn't contain it.
const OLD_NAME = new RegExp(['pipe', 'line'].join(''), 'i');

const here = fileURLToPath(new URL('.', import.meta.url));
const roots = [here, join(here, '../../../packages/dashboard/src')];

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sources(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe('wording', () => {
  it('calls them AI Suites, never by the old name', () => {
    const files = roots.flatMap(sources);
    expect(files.length).toBeGreaterThan(100);
    const offenders = files.filter((file) => OLD_NAME.test(readFileSync(file, 'utf8'))).map((file) => relative(join(here, '../../..'), file));
    expect(offenders).toEqual([]);
  });
});
