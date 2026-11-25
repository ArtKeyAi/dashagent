import { chmodSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { removeTree } from './remove-tree';

it('deletes a folder that holds read-only files, as git writes its packs', () => {
  const root = mkdtempSync(join(tmpdir(), 'dashagent-remove-'));
  mkdirSync(join(root, '.git', 'objects', 'pack'), { recursive: true });
  const pack = join(root, '.git', 'objects', 'pack', 'pack-1.pack');
  writeFileSync(pack, 'x');
  chmodSync(pack, 0o444);
  removeTree(root);
  expect(existsSync(root)).toBe(false);
});
