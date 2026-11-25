import type { RunId } from '@dashagent/types';

/**
 * One run, live: status, steps, gates with cost, and the running step's permission and question cards (M3 task 6).
 * The action panel shows it in full; a chat shows it inline (`variant="chat"`), where the user can answer it too.
 */
export function RunCard({ runId, variant }: { runId: RunId; variant: 'panel' | 'chat' }) {
  return (
    <div className="rounded-md border border-border p-4 text-body text-fg-secondary">
      Run {runId} ({variant})
    </div>
  );
}
