import type { RunInfo } from '@dashagent/types';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { DEFAULT_RUNS } from './dashboard';
import { useDashboard, type Resource } from './hooks';
import { isActive, sortRuns } from './live';

/** How long a finished run stays among the active ones: long enough to see how it ended and open what it made. */
export const FINISHED_STAYS_MS = 60_000;

/** The runs going now, plus those that ended in the last minute, newest first. */
export function activeRuns(runs: Iterable<RunInfo>, now: number, stays = FINISHED_STAYS_MS): RunInfo[] {
  return sortRuns([...runs].filter((run) => isActive(run) || (run.endedAt !== null && now - run.endedAt < stays)));
}

/** When the first of these finished runs leaves, or null when none will. */
export function nextLeave(runs: readonly RunInfo[], stays = FINISHED_STAYS_MS): number | null {
  const ends = runs.filter((run) => !isActive(run) && run.endedAt !== null).map((run) => run.endedAt! + stays);
  return ends.length > 0 ? Math.min(...ends) : null;
}

/**
 * M6d: every active run of the suite, plus those that finished in the last minute, newest first. It reads the
 * dashboard's own run list and the host's run events, not a component's state, so it's the same after a remount, a
 * page switch or a reload: a run started elsewhere (the chat, a schedule, another page) shows too.
 */
export function useActiveRuns(): Resource<RunInfo[]> {
  const dashboard = useDashboard();
  const snapshot = useSyncExternalStore(dashboard.subscribe, dashboard.snapshot);
  useEffect(() => dashboard.loadRuns(DEFAULT_RUNS), [dashboard]);
  // Bumped when a finished run's minute is up, so it leaves.
  const [tick, setTick] = useState(0);
  const byId = snapshot.runs.byId;
  // `tick` is the clock: it reruns the filter when a run's minute is up.
  const runs = useMemo(() => activeRuns(Object.values(byId), Date.now()), [byId, tick]);
  const leave = nextLeave(runs);
  useEffect(() => {
    if (leave === null) return;
    const timer = setTimeout(() => setTick((value) => value + 1), Math.max(0, leave - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [leave]);

  const { loaded, error } = snapshot.list;
  return {
    data: loaded || runs.length > 0 ? runs : undefined,
    error,
    loading: !loaded && !error,
    refresh: dashboard.retryRuns,
  };
}
