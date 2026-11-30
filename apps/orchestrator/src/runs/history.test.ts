import { mkdtempSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RunRecord } from '@dashagent/suite';
import { runElapsedMs } from '@dashagent/types';
import { expect, it } from 'vitest';
import { runDir, saveRun } from './files';
import { createHistory } from './history';

const SUITE = 'suite001';

const record = (id: string, more: Partial<RunRecord>): RunRecord => ({
  version: 1,
  id,
  suiteId: SUITE,
  kind: 'suite',
  number: 1,
  status: 'running',
  agentId: 'claude',
  mode: 'auto',
  autoApprove: false,
  inputs: {},
  startedAt: 1_000,
  endedAt: null,
  plan: [],
  gates: [],
  feedback: [],
  checkpoints: { before: null, run: null, undo: null },
  error: null,
  ...more,
});

it("leaves the time the app was closed out of a run's time (M6e QA)", () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'dash-history-'));
  try {
    // Going when the app shut down at 31 s (the shutdown stamps it); going when it crashed (its last write, at 41 s);
    // waiting at a gate when the app shut down at 61 s.
    saveRun(dataDir, record('closed01', { endedAt: 31_000 }));
    saveRun(dataDir, record('crashed1', {}));
    utimesSync(join(runDir(dataDir, SUITE, 'crashed1'), 'run.json'), 41, 41);
    saveRun(dataDir, record('waiting1', { status: 'waiting', endedAt: 61_000 }));

    const runs = createHistory({ dataDir, suiteIds: () => [SUITE], now: () => 400_000 }).runsOf(SUITE);
    expect(runs.get('closed01')).toMatchObject({ status: 'stopped', endedAt: 31_000, error: 'The app closed during this run.' });
    expect(runElapsedMs(runs.get('closed01')!, 400_000)).toBe(30_000);
    expect(runs.get('crashed1')).toMatchObject({ status: 'stopped', endedAt: 41_000 });
    // It waits on from the app's start: the closed time is a pause.
    expect(runs.get('waiting1')).toMatchObject({ status: 'waiting', endedAt: null, pausedMs: 339_000 });
    expect(runElapsedMs(runs.get('waiting1')!, 410_000)).toBe(70_000);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});
