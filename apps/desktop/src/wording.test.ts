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

  // M6f: the app's own engine never shows by name; providers do ("OpenCode Go", "OpenCode Zen"). Onboarding still names
  // the user's own OpenCode config file when it imports MCP servers from it. Comments and demo data don't show.
  it('never names the engine behind the model providers', () => {
    const allowed = /OpenCode (Go|Zen)/g;
    const offenders = roots
      .flatMap(sources)
      .filter((file) => !/[\\/](lib[\\/]demo|onboarding)[\\/]|\.test\.tsx?$/.test(file))
      .filter((file) =>
        readFileSync(file, 'utf8')
          .split('\n')
          .some((line) => !/^\s*(\/\/|\*|\/\*)/.test(line) && line.replace(allowed, '').includes('OpenCode')),
      )
      .map((file) => relative(join(here, '../../..'), file));
    expect(offenders).toEqual([]);
  });
});
