import { useSyncExternalStore } from 'react';

/**
 * The app's Agents panel, from anywhere: the top bar's agents button, a run line in a chat, a waiting row, or the
 * orchestrator's `activity.show` event (the chat asked for it). The panel opens at a run and its step when given.
 * One panel per window; the host that draws it reads `useAgentsPanel()`.
 */
export interface AgentsTarget {
  runId: string | null;
  stepId: string | null;
}

export interface AgentsPanelState {
  open: boolean;
  target: AgentsTarget | null;
  /** Opened from the keyboard: appears at once (DESIGN.md: keyboard actions don't animate). */
  instant: boolean;
  /** Grows on every show, so the same target can be asked for twice. */
  seq: number;
}

let state: AgentsPanelState = { open: false, target: null, instant: false, seq: 0 };
const listeners = new Set<() => void>();
const set = (next: AgentsPanelState) => {
  state = next;
  for (const listener of listeners) listener();
};

export function showAgents(target: Partial<AgentsTarget> = {}, options: { instant?: boolean } = {}): void {
  const at = target.runId ? { runId: target.runId, stepId: target.stepId ?? null } : null;
  set({ open: true, target: at, instant: options.instant ?? false, seq: state.seq + 1 });
}

export function hideAgents(): void {
  if (state.open) set({ ...state, open: false });
}

export function toggleAgents(options: { instant?: boolean } = {}): void {
  if (state.open) hideAgents();
  else showAgents({}, options);
}

export function useAgentsPanel(): AgentsPanelState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
}
