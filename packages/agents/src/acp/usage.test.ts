import { describe, expect, it } from 'vitest';
import { readUsageFixture } from './test-fixtures';
import { parseUsage } from './usage';

const NOW = 1_795_000_000_000;
const run = (stdout: string, code = 0, stderr = '') => parseUsage({ stdout, stderr, code }, NOW);

describe('/usage', () => {
  it('reads sign-in and every plan window', () => {
    const check = run(readUsageFixture());
    expect(check.auth.state).toBe('signedIn');
    expect(check.problem).toBeNull();
    expect(check.usage?.windows.map((window) => window.id)).toEqual(['gemini-weekly', 'gemini-5h', '3p-weekly', '3p-5h']);
    expect(check.usage?.windows[1]).toEqual({
      id: 'gemini-5h',
      label: 'Gemini Models: 5-hour limit',
      usedPercent: 0.35,
      resetsAt: Date.parse('2026-11-25T10:31:01Z'),
      kind: 'fiveHour',
    });
    // An unused window reports its reset at the epoch.
    expect(check.usage?.windows[2]).toMatchObject({ label: 'Claude and GPT models: Weekly limit', usedPercent: 0, resetsAt: null });
  });

  it('refuses to count a reply that ran a model turn', () => {
    const turn = JSON.stringify({ ...JSON.parse(readUsageFixture()), num_turns: 1 });
    expect(run(turn)).toMatchObject({ auth: { state: 'unknown' }, usage: null, problem: expect.stringContaining('model turn') });
  });

  it('reads signed out only from known messages', () => {
    expect(run('', 1, 'Print mode: not logged in and no controlling terminal; cannot complete interactive login').auth.state).toBe('signedOut');
    expect(run('', 1, 'something else went wrong').auth.state).toBe('unknown');
  });
});
