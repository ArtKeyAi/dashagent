import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExported } from './exported';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hd-exported-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('open and reveal after an export', () => {
  it('acts only on a file this suite exported', () => {
    const exported = createExported('win32');
    const report = join(dir, 'Report.csv');
    const other = join(dir, 'other.csv');
    writeFileSync(report, 'a');
    writeFileSync(other, 'b');
    exported.remember('finance', report);

    expect(exported.check('finance', join(dir, 'report.CSV'))).toBe(join(dir, 'report.CSV'));
    expect(() => exported.check('finance', other)).toThrow('Only a file this dashboard exported');
    expect(() => exported.check('seo', report)).toThrow('Only a file this dashboard exported');
    rmSync(report);
    expect(() => exported.check('finance', report)).toThrow('no longer where it was saved');
  });
});
