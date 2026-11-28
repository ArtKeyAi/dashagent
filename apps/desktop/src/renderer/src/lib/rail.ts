import type { PipelineId } from '@dashagent/types';
import { useSyncExternalStore } from 'react';

/**
 * The sidebar's rail: while a pipeline's dashboard is open, the app's sidebar narrows to a rail of icons so the
 * dashboard gets the room. The dashboard page says when it's open; App reads it. The rail's "+" asks the Pipelines page
 * to start an import, wherever the request comes from.
 */

let openDashboard: PipelineId | null = null;
const listeners = new Set<() => void>();
const notify = () => {
  for (const listener of listeners) listener();
};

/** The dashboard page calls this when it shows a pipeline's dashboard; returns the call for when it goes away. */
export function showDashboard(pipelineId: PipelineId): () => void {
  openDashboard = pipelineId;
  notify();
  return () => {
    if (openDashboard !== pipelineId) return;
    openDashboard = null;
    notify();
  };
}

/** The pipeline whose dashboard is open, or null. */
export function useOpenDashboard(): PipelineId | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => openDashboard,
  );
}

const importListeners = new Set<(instant: boolean) => void>();

/** Asks the Pipelines page to open the import dialog, as its own Import button does. */
export function requestImport(instant: boolean): void {
  for (const listener of importListeners) listener(instant);
}

/** The Pipelines page listens with this; returns the cleanup. */
export function onImportRequest(listener: (instant: boolean) => void): () => void {
  importListeners.add(listener);
  return () => importListeners.delete(listener);
}
