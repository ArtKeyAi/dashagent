import type { OrchestratorStatus } from '@dashagent/types';
import { useEffect, useState } from 'react';
import { onEvent, request } from './lib/api';

// Placeholder screen for the packaging slice. Task 3 replaces it with the DESIGN.md shell.
export function App() {
  const [status, setStatus] = useState<OrchestratorStatus | null>(null);

  useEffect(() => {
    const keepNewest = (next: OrchestratorStatus) =>
      setStatus((current) => (current && current.since > next.since ? current : next));
    void request('orchestrator.status', {}).then(keepNewest);
    return onEvent((event) => {
      if (event.name === 'orchestrator.status') keepNewest(event.payload);
    });
  }, []);

  return (
    <main style={{ padding: 72, fontFamily: 'system-ui', fontSize: 14 }}>
      <h1 style={{ fontSize: 20 }}>Dashagent</h1>
      <p data-testid="orchestrator-state">Orchestrator: {status?.state ?? 'unknown'}</p>
      {status?.info && (
        <p>
          pid {status.info.pid}, Node {status.info.nodeVersion}, v{status.info.version}
        </p>
      )}
      {status?.error && <p>{status.error}</p>}
      <button type="button" onClick={() => void request('orchestrator.restart', {})}>
        Restart orchestrator
      </button>
    </main>
  );
}
