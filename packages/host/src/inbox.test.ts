import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readBytes, writeBytes } from './files';
import { importFiles, safeFileName } from './inbox';

let base: string;
let suite: string;
let outside: string;
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'hd-inbox-'));
  suite = join(base, 'suite');
  outside = join(base, 'downloads');
  mkdirSync(suite);
  mkdirSync(outside);
});
afterEach(() => {
  rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const source = (name: string, text: string) => {
  const path = join(outside, name);
  writeFileSync(path, text);
  return path;
};

describe('importing into the inbox', () => {
  it('makes names safe for every platform and the dashboard path rules', () => {
    expect(safeFileName('Rechnung März: Q1?.pdf')).toBe('Rechnung März- Q1-.pdf');
    expect(safeFileName('../../evil\\name.csv')).toBe('evil-name.csv');
    expect(safeFileName('CON.txt')).toBe('CON-file.txt');
    expect(safeFileName('.hidden. ')).toBe('hidden');
    expect(safeFileName('???')).toBe('file');
    expect(safeFileName(`${'a'.repeat(200)}.jpeg`)).toHaveLength(80);
  });

  it('never overwrites: a taken name moves on to the next free one', async () => {
    mkdirSync(join(suite, 'inbox'));
    writeFileSync(join(suite, 'inbox', 'bank.csv'), 'already here');
    const first = source('bank.csv', 'a,b\n1,2\n');
    const files = await importFiles(suite, [first, first], ['.CSV']);
    expect(files).toEqual([
      { path: 'inbox/bank (2).csv', name: 'bank.csv', size: 8, type: 'text/csv' },
      { path: 'inbox/bank (3).csv', name: 'bank.csv', size: 8, type: 'text/csv' },
    ]);
    expect(readFileSync(join(suite, 'inbox', 'bank.csv'), 'utf8')).toBe('already here');
    expect(readFileSync(join(suite, 'inbox', 'bank (3).csv'), 'utf8')).toBe('a,b\n1,2\n');
  });

  it('refuses the whole import over the size cap or a type it did not ask for', async () => {
    const small = source('small.csv', 'x');
    const big = source('big.csv', 'x'.repeat(2_500_000));
    await expect(importFiles(suite, [small, big], [], 2_000_000)).rejects.toThrow('"big.csv" is 2.5 MB: files up to 2 MB can be imported.');
    await expect(importFiles(suite, [source('run.exe', 'x')], ['csv'])).rejects.toThrow("isn't one of the types this asks for (csv)");
    expect(() => readFileSync(join(suite, 'inbox', 'small.csv'))).toThrow();
  });
});

describe('binary files', () => {
  it('writes bytes and reads the same bytes back', async () => {
    const bytes = Buffer.from([0, 255, 137, 80, 78, 71, 13, 10, 26, 10, 0xef, 0xbb, 0xbf]);
    expect(writeBytes(suite, 'out/image.png', bytes).size).toBe(bytes.length);
    const read = await readBytes(suite, 'out/image.png');
    expect(Buffer.from(read.base64, 'base64').equals(bytes)).toBe(true);
    expect(read).toMatchObject({ text: '', truncated: false, size: bytes.length });
  });
});
