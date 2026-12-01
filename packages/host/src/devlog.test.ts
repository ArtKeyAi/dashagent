import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DevLogEntry } from '@dashagent/types';
import { createDevLog, summarize } from './devlog';

const dirs: string[] = [];
const folder = () => {
  const dir = mkdtempSync(join(tmpdir(), 'devlog-'));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const lines = (path: string) => readFileSync(path, 'utf8').trim().split('\n').map((line) => JSON.parse(line));

describe('the developer log writer', () => {
  it('writes entries readers can parse, with every key value replaced by its label', () => {
    const path = join(folder(), '.dashagent-dev', 'dev-log.jsonl');
    const log = createDevLog(path, { source: 'dev', secrets: () => [{ value: 'sk-live-123456', label: '[SEO_API_KEY]' }], now: () => new Date('2026-12-01T10:00:00Z') });
    log.write({ type: 'call', method: 'net.fetch', params: summarize({ url: 'https://api.example.com/?k=sk-live-123456' }), ok: true, result: null, error: null, ms: 4 });
    log.write({ type: 'console', level: 'log', message: 'token sk-live-123456' });
    const text = readFileSync(path, 'utf8');
    expect(text).not.toContain('sk-live-123456');
    expect(text).toContain('[SEO_API_KEY]');
    for (const entry of lines(path)) expect(DevLogEntry.safeParse(entry).success).toBe(true);
    expect(lines(path)[0]).toMatchObject({ v: 1, t: '2026-12-01T10:00:00.000Z', source: 'dev', type: 'call' });
  });

  it('keeps the last lines, and logs its own bad entry as a host error instead of throwing', () => {
    const path = join(folder(), 'app-log.jsonl');
    writeFileSync(path, `${Array.from({ length: 8 }, (_, i) => JSON.stringify({ n: i })).join('\n')}\n`);
    const log = createDevLog(path, { source: 'app', maxLines: 5 });
    expect(lines(path).map((line) => line.n)).toEqual([3, 4, 5, 6, 7]);
    log.write({ type: 'build', ok: true } as never);
    expect(lines(path).at(-1)).toMatchObject({ type: 'error', where: 'host', source: 'app' });
  });

  it('summarizes long values with an ellipsis', () => {
    expect(summarize('x'.repeat(600))).toHaveLength(501);
    expect(summarize({ a: 1 })).toBe('{"a":1}');
  });
});
