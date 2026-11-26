import { useSyncExternalStore } from 'react';

/**
 * Which schedule proposals the user set aside with Later (they stay in the waiting list), and a request to show one
 * again, from the top bar's list. Kept for the session.
 */
let state: { later: ReadonlySet<string>; asked: string | null } = { later: new Set(), asked: null };
const listeners = new Set<() => void>();
const set = (next: typeof state) => {
  state = next;
  for (const listener of listeners) listener();
};

export function setAside(scheduleId: string): void {
  set({ later: new Set([...state.later, scheduleId]), asked: state.asked === scheduleId ? null : state.asked });
}

export function showProposal(scheduleId: string): void {
  const later = new Set(state.later);
  later.delete(scheduleId);
  set({ later, asked: scheduleId });
}

export function useProposalState() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
}
