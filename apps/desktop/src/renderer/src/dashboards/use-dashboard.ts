import type { DashboardInfo, SuiteId } from '@dashagent/types';
import { useEffect, useState } from 'react';
import { call, errorMessage, listen } from '@/lib/data';

/**
 * A suite's dashboard: its build and its edit job, kept current by `dashboards.changed`. The page keys on
 * `status` (`none` means the suite is Imported, not Created), so Create and its undo switch the page live.
 */
export function useDashboard(suiteId: SuiteId) {
  const [info, setInfo] = useState<DashboardInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    // Subscribe first, then load: an event that lands while the answer is on its way is newer than the answer.
    let heard = false;
    const stop = listen((event) => {
      if (event.name !== 'dashboards.changed' || event.payload.suiteId !== suiteId) return;
      heard = true;
      setInfo(event.payload);
      setError(null);
    });
    call('dashboards.get', { suiteId }).then(
      (next) => {
        if (!live || heard) return;
        setInfo(next);
        setError(null);
      },
      (cause: unknown) => live && setError(errorMessage(cause)),
    );
    return () => {
      live = false;
      stop();
    };
  }, [suiteId, attempt]);

  return { info, error, retry: () => setAttempt((n) => n + 1) };
}

export type DashboardState = ReturnType<typeof useDashboard>;
