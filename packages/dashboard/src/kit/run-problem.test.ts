import type { RecordRow, RunInfo, RunStep } from '@dashagent/types';
import { describe, expect, it } from 'vitest';
import { rowRun } from './blocks/records';
import { needsSetup } from './blocks/run-problem';
import { stepMark } from './format';

/** M6b: a failed run reads as failed, its never-reached steps as not run, and a missing tool or key says where to fix it. */

const step = (id: string, status: RunStep['status']): RunStep =>
  ({ id, agent: id, title: id, status, summary: null, error: null, usage: null, startedAt: null, endedAt: null, waitingFor: null }) as RunStep;

describe('a failed run', () => {
  it('marks the steps it never reached as not run, not queued or stopped', () => {
    const failed = { status: 'failed', gates: [], requests: [] } as unknown as RunInfo;
    const running = { status: 'running', gates: [], requests: [] } as unknown as RunInfo;
    expect(stepMark(step('read-competitors', 'pending'), failed).label).toBe('Not run');
    expect(stepMark(step('research', 'failed'), failed).label).toBe('Failed');
    expect(stepMark(step('read-competitors', 'pending'), running).label).toBe('Queued');
  });

  it("shows on the row it last wrote, so the status it left (\"researching\") can't read as still working", () => {
    const row = { id: 'ai-agent', fields: { status: 'researching' }, createdAt: 1, updatedAt: 2, by: { kind: 'step', runId: 'p9q01xpl', stepId: 'setup' } } as RecordRow;
    const failed = { id: 'p9q01xpl', status: 'failed', startedAt: 10, record: null } as unknown as RunInfo;
    const older = { id: 'olderrun', status: 'completed', startedAt: 5, record: { collection: 'posts', id: 'ai-agent' } } as unknown as RunInfo;
    const other = { id: 'elsewhr1', status: 'failed', startedAt: 20, record: { collection: 'posts', id: 'other' } } as unknown as RunInfo;
    expect(rowRun(row, 'posts', [older, failed, other])?.id).toBe('p9q01xpl');
    // A newer run started on the row, that went well, is the one the row stands for.
    const retried = { id: 'retried1', status: 'completed', startedAt: 30, record: { collection: 'posts', id: 'ai-agent' } } as unknown as RunInfo;
    expect(rowRun(row, 'posts', [failed, retried])?.status).toBe('completed');
    expect(rowRun(row, 'topics', [other])).toBeNull();
  });

  it('points to setup when a tool, key or file is missing', () => {
    expect(needsSetup("DataForSEO, TinyFish, Exa, helpers/ai-fanout.mjs and bhived-context.md are all unavailable in this environment")).toBe(true);
    expect(needsSetup('The SEO_API_KEY key is missing.')).toBe(true);
    expect(needsSetup('The draft was too long for the editor.')).toBe(false);
    // A busy API is a reason to try again later, not to set anything up.
    expect(needsSetup('The search API answered 429: too many requests. Try again in a minute.')).toBe(false);
  });
});
