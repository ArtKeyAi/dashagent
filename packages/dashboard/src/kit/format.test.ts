import type { RunInfo, RunStep } from '@dashagent/types';
import { describe, expect, it } from 'vitest';
import { heldUntil, runMark, stepMark } from './format';

const step = (status: RunStep['status']): RunStep => ({
  id: 'draft',
  agent: 'writer',
  title: 'Draft the post',
  status,
  summary: null,
  error: null,
  usage: null,
  startedAt: null,
  endedAt: null,
  waitingFor: null,
});

const held = (until: number | null) =>
  ({ status: 'running', gates: [], requests: [], held: { until, agentId: 'claude', reason: 'Claude Code’s 5-hour limit is used up' } }) as unknown as RunInfo;

describe('a run held for the agent’s plan limit', () => {
  it('reads as held in the idle grey, and none of its steps as working', () => {
    const now = new Date(2026, 10, 26, 12, 0).getTime();
    const at = new Date(2026, 10, 26, 14, 5).getTime();
    expect(heldUntil(held(at).held!, now)).toMatch(/^Held until 0?2:05|^Held until 14:05/);
    expect(runMark(held(null))).toEqual({ tone: 'idle', label: 'Held until the limit resets' });
    expect(stepMark(step('running'), held(null))).toEqual({ tone: 'idle', label: 'Held' });
    expect(runMark({ ...held(null), held: null })).toMatchObject({ tone: 'running', pulse: true, label: 'Running' });
  });
});
