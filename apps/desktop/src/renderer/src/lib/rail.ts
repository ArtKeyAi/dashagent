import type { SuiteId } from '@dashagent/types';
import { useSyncExternalStore } from 'react';

/**
 * The sidebar's rail: while a suite's dashboard is open, the app's sidebar narrows to a rail of icons so the
 * dashboard gets the room. The suite view says when a dashboard is open; App reads it. The rail's "+" asks the Suites page
 * to start an import, wherever the request comes from.
 */

let openDashboard: SuiteId | null = null;
const listeners = new Set<() => void>();
const notify = () => {
  for (const listener of listeners) listener();
};

/** The suite view calls this from a Created suite's first frame (so nothing moves); returns the call for when it goes away. */
export function showDashboard(suiteId: SuiteId): () => void {
  openDashboard = suiteId;
  notify();
  return () => {
    if (openDashboard !== suiteId) return;
    openDashboard = null;
    notify();
  };
}

/** The suite whose dashboard is open, or null. */
export function useOpenDashboard(): SuiteId | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => openDashboard,
  );
}

const importListeners = new Set<(instant: boolean) => void>();

/** Asks the Suites page to open the import dialog, as its own Import button does. */
export function requestImport(instant: boolean): void {
  for (const listener of importListeners) listener(instant);
}

/** The Suites page listens with this; returns the cleanup. */
export function onImportRequest(listener: (instant: boolean) => void): () => void {
  importListeners.add(listener);
  return () => importListeners.delete(listener);
}
