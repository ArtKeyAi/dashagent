import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { generatedDocs } from './generate';

const packages = join(import.meta.dirname, '..', '..', '..');

describe('the generated docs kept in git', () => {
  it('match their sources', () => {
    for (const [path, text] of Object.entries(generatedDocs(packages))) {
      const file = join(packages, path);
      const committed = existsSync(file) ? readFileSync(file, 'utf8').replaceAll('\r\n', '\n') : null;
      expect(committed === text, `packages/${path} is out of date: run "pnpm --filter @dashagent/cli run docs" and commit it.`).toBe(true);
    }
  });
});
