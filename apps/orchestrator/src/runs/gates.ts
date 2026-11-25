import type { RunRecord } from '@dashagent/pipeline';
import type { GateDecision } from './coordinator';
import type { Live, RunKit } from './kit';

/** Waits at a gate while the run is live; a second wait on the same gate shares the first. Stop counts as "stopped". */
export function waitForGate(kit: RunKit, record: RunRecord, state: Live, stepId: string): Promise<GateDecision> {
  const existing = state.gates.get(stepId);
  if (existing) return existing.promise;
  const { signal } = state.abort;
  let resolve!: (decision: GateDecision) => void;
  const promise = new Promise<GateDecision>((done) => (resolve = done));
  const onAbort = () => decide('stopped');
  const decide = (decision: GateDecision) => {
    if (!state.gates.has(stepId)) return;
    state.gates.delete(stepId);
    signal.removeEventListener('abort', onAbort);
    resolve(decision);
    if (decision !== 'stopped') syncWaiting(kit, record, state);
  };
  state.gates.set(stepId, { promise, decide });
  syncWaiting(kit, record, state);
  if (signal.aborted) onAbort();
  else signal.addEventListener('abort', onAbort, { once: true });
  return promise;
}

/** A live run is `waiting` while any gate waits, else `running`. */
function syncWaiting(kit: RunKit, record: RunRecord, state: Live): void {
  const next = state.gates.size > 0 ? 'waiting' : 'running';
  if (record.status === next || (record.status !== 'running' && record.status !== 'waiting')) return;
  record.status = next;
  kit.changed(record, true);
}
