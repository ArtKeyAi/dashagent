import type { OrchestratorStatus } from '@dashagent/types';
import { useCallback, useEffect, useState } from 'react';
import { onEvent, request } from './api';

/** The orchestrator's latest status, kept current by events, and a way to restart it. */
export function useOrchestratorStatus() {
  const [status, setStatus] = useState<OrchestratorStatus | null>(null);
  const [restarting, setRestarting] = useState(false);
  const [restartError, setRestartError] = useState<string | null>(null);

  const keepNewest = useCallback((next: OrchestratorStatus) => {
    setStatus((current) => (current && current.since > next.since ? current : next));
  }, []);

  useEffect(() => {
    const unsubscribe = onEvent((event) => {
      if (event.name === 'orchestrator.status') keepNewest(event.payload);
    });
    request('orchestrator.status', {}).then(keepNewest, (error: unknown) => {
      keepNewest({ state: 'failed', info: null, error: messageOf(error), since: Date.now() });
    });
    return unsubscribe;
  }, [keepNewest]);

  const restart = useCallback(() => {
    setRestarting(true);
    setRestartError(null);
    request('orchestrator.restart', {})
      .then(keepNewest, (error: unknown) => setRestartError(messageOf(error)))
      .finally(() => setRestarting(false));
  }, [keepNewest]);

  return { status, restart, restarting, restartError };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
