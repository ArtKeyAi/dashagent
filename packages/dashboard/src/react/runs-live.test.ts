import type { DashboardFrameEvent, RunInfo } from '@dashagent/types';
import { describe, expect, it } from 'vitest';
import type { Connection } from '../client';
import { createDashboard } from './dashboard';
import { activeRuns, nextLeave } from './runs-live';

function run(id: string, partial: Partial<RunInfo> = {}): RunInfo {
  return {
    id,
    suiteId: 'pipe0001',
    kind: 'suite',
    number: 1,
    status: 'running',
    agentId: 'claude',
    mode: 'manual',
    inputs: {},
    startedAt: 1_000,
    endedAt: null,
    steps: [],
    gates: [],
    requests: [],
    usage: { inputTokens: null, outputTokens: null, costUsd: null, durationMs: 0 },
    outputs: [],
    feedback: [],
    error: null,
    canResume: false,
    canUndo: false,
    ...partial,
  };
}

/** A host that answers `runs.list` with `listed` and lets the test send events. */
function fakeConnection(listed: RunInfo[]) {
  const listeners = new Set<(event: DashboardFrameEvent) => void>();
  const connection = {
    hello: { type: 'hello', version: 1, job: null, draft: null },
    call: async (method: string) => {
      if (method !== 'runs.list') throw new Error(`unexpected ${method}`);
      return listed;
    },
    onEvent(listener: (event: DashboardFrameEvent) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    send() {},
    close() {},
  } as unknown as Connection;
  return { connection, emit: (event: DashboardFrameEvent) => listeners.forEach((listener) => listener(event)) };
}

describe('active runs', () => {
  it('merges the fetched list with run events, and keeps a finished run for one minute', async () => {
    const now = 1_000_000;
    const host = fakeConnection([
      run('going', { number: 3, startedAt: now - 30_000 }),
      run('just-done', { number: 2, status: 'completed', startedAt: now - 90_000, endedAt: now - 10_000 }),
      run('long-done', { number: 1, status: 'completed', startedAt: now - 600_000, endedAt: now - 120_000 }),
    ]);
    const dashboard = createDashboard(host.connection);
    dashboard.loadRuns(50);
    await new Promise((resolve) => setTimeout(resolve, 0));
    // A run another page (or the chat) started, and the first run ending, both as events.
    host.emit({ type: 'run', run: run('started-elsewhere', { number: 4, startedAt: now - 1_000 }) });
    host.emit({ type: 'run', run: run('going', { number: 3, startedAt: now - 30_000, status: 'failed', endedAt: now }) });

    const all = () => Object.values(dashboard.snapshot().runs.byId);
    expect(activeRuns(all(), now).map((item) => item.id)).toEqual(['started-elsewhere', 'going', 'just-done']);
    // The first finished run leaves a minute after it ended; the failed one a minute after that.
    expect(nextLeave(activeRuns(all(), now))).toBe(now - 10_000 + 60_000);
    expect(activeRuns(all(), now + 55_000).map((item) => item.id)).toEqual(['started-elsewhere', 'going']);
    expect(activeRuns(all(), now + 61_000).map((item) => item.id)).toEqual(['started-elsewhere']);
    dashboard.close();
  });
});
