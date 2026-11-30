import type { ImportInfo, SuiteId } from '@dashagent/types';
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
let pendingImport: { instant: boolean } | null = null;

/**
 * Asks the Suites page to open the import dialog, as its own Import button does. Asked while the page isn't mounted
 * (the Welcome page's Import), the request waits for it.
 */
export function requestImport(instant: boolean): void {
  if (importListeners.size === 0) pendingImport = { instant };
  for (const listener of importListeners) listener(instant);
}

/** The Suites page listens with this, and takes a waiting request at once; returns the cleanup. */
export function onImportRequest(listener: (instant: boolean) => void): () => void {
  importListeners.add(listener);
  if (pendingImport) {
    const { instant } = pendingImport;
    pendingImport = null;
    listener(instant);
  }
  return () => importListeners.delete(listener);
}

const followListeners = new Set<(info: ImportInfo) => void>();
let pendingFollow: ImportInfo | null = null;

/**
 * M8: an import started elsewhere (a marketplace install or update) opens on the Suites page, in the same dialog and
 * review as any other. Asked while the page isn't mounted, the request waits for it.
 */
export function requestImportFollow(info: ImportInfo): void {
  if (followListeners.size === 0) pendingFollow = info;
  for (const listener of followListeners) listener(info);
}

/** The Suites page listens with this, and takes a waiting request at once; returns the cleanup. */
export function onImportFollow(listener: (info: ImportInfo) => void): () => void {
  followListeners.add(listener);
  if (pendingFollow) {
    const info = pendingFollow;
    pendingFollow = null;
    listener(info);
  }
  return () => followListeners.delete(listener);
}
