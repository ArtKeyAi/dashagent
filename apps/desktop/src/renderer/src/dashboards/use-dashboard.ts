import type { DashboardInfo, PipelineId } from '@dashagent/types';
import { useEffect, useState } from 'react';
import { call, errorMessage, listen } from '@/lib/data';

/**
 * A pipeline's dashboard: its build and its edit job, kept current by `dashboards.changed`. The page keys on
 * `status` (`none` means the pipeline is Imported, not Created), so Create and its undo switch the page live.
 */
export function useDashboard(pipelineId: PipelineId) {
  const [info, setInfo] = useState<DashboardInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    // Subscribe first, then load: an event that lands while the answer is on its way is newer than the answer.
    let heard = false;
    const stop = listen((event) => {
      if (event.name !== 'dashboards.changed' || event.payload.pipelineId !== pipelineId) return;
      heard = true;
      setInfo(event.payload);
      setError(null);
    });
    call('dashboards.get', { pipelineId }).then(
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
  }, [pipelineId, attempt]);

  return { info, error, retry: () => setAttempt((n) => n + 1) };
}

export type DashboardState = ReturnType<typeof useDashboard>;
