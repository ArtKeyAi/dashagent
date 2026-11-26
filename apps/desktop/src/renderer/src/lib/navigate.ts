import type { PipelineId } from '@dashagent/types';
import { useSyncExternalStore } from 'react';

/**
 * Asks the app to open a pipeline from anywhere (the top bar's waiting list, the Schedules page). App switches to
 * Pipelines; the Pipelines page opens the pipeline and marks the request done. A request made while the Pipelines page
 * isn't mounted waits for it.
 */
export interface PipelineRequest {
  pipelineId: PipelineId;
  seq: number;
}

let pending: PipelineRequest | null = null;
let seq = 0;
const listeners = new Set<() => void>();
const notify = () => {
  for (const listener of listeners) listener();
};

export function openPipeline(pipelineId: PipelineId): void {
  pending = { pipelineId, seq: ++seq };
  notify();
}

export function donePipelineRequest(request: PipelineRequest): void {
  if (pending?.seq !== request.seq) return;
  pending = null;
  notify();
}

export function usePipelineRequest(): PipelineRequest | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => pending,
  );
}

const PIPELINE_HASH = /^#pipeline=([a-z0-9]{8})$/;

/**
 * Main opens the window on a pipeline with `#pipeline=<id>` (the tray menu, a notification): on a new window at load,
 * on an open one by changing only the fragment. Reads it at start and on every change, opens that pipeline, and clears
 * the fragment (keeping `?data=`), so the same pipeline can be asked for again. Returns the cleanup.
 */
export function followPipelineHash(): () => void {
  const read = () => {
    const match = PIPELINE_HASH.exec(window.location.hash);
    if (!match) return;
    const url = new URL(window.location.href);
    url.hash = '';
    window.history.replaceState(null, '', url);
    openPipeline(match[1]!);
  };
  read();
  window.addEventListener('hashchange', read);
  return () => window.removeEventListener('hashchange', read);
}
