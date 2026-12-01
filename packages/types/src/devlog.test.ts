import { describe, expect, it } from 'vitest';
import { DEV_LOG_TYPES, DevLogEntry } from './devlog';

const at = { v: 1, t: '2026-12-01T10:00:00.000Z', source: 'dev' } as const;

const one: Record<(typeof DEV_LOG_TYPES)[number], object> = {
  build: { ok: false, ms: 120, problems: [{ file: 'dashboard/App.tsx', line: 4, message: 'Cannot find name "x".' }], warnings: [] },
  reload: { reason: 'save', files: ['dashboard/pages/Home.tsx'] },
  call: { method: 'records.list', params: '{"collection":"deals"}', ok: true, result: '{"rows":[…3],"total":3}', error: null, ms: 3 },
  net: { method: 'GET', url: 'https://api.example.com/v1', status: null, ms: 0, keyHeaders: ['SEO_API_KEY'], refused: 'api.example.com is not under domains:' },
  gate: { target: 'action:publish', kind: 'publish', label: 'Publish the post', state: 'waiting', runId: 'run00001' },
  action: { name: 'publish', inputs: '{"slug":"a"}', ok: false, exitCode: 1, ms: 40, summary: null, stderr: 'TypeError: x is undefined', records: 0 },
  run: { runId: 'run00001', kind: 'suite', workflow: 'write-post', status: 'running', simulated: true },
  error: { where: 'frame', message: 'Cannot read properties of undefined', stack: null, file: 'dashboard/pages/Home.tsx', line: 12 },
  console: { level: 'warn', message: 'no rows yet' },
  pull: { files: ['suite.yaml'], applied: false, waiting: 'It adds the key MAIL_TOKEN.', error: null },
};

describe('the developer log', () => {
  it('parses one entry of each type, and refuses an unknown type or a missing field', () => {
    for (const type of DEV_LOG_TYPES) expect(DevLogEntry.safeParse({ ...at, type, ...one[type] }).success, type).toBe(true);
    expect(DevLogEntry.safeParse({ ...at, type: 'other' }).success).toBe(false);
    expect(DevLogEntry.safeParse({ ...at, type: 'call', method: 'suite.get' }).success).toBe(false);
  });
});
