import type { PipelineId } from '@dashagent/types';

/**
 * Asks a pipeline's page to show Connect, or to start a run, from somewhere that isn't on that page yet: the review
 * after Accept opens the pipeline with Connect in its Setup tab, or with a run starting once Connect is done. The page
 * takes the request when it mounts, so a request for a pipeline that never opens just waits and is replaced.
 */

export interface ConnectRequest {
  pipelineId: PipelineId;
  /** The row to focus, for example the first missing one after a refused run. */
  focus: string | null;
  /** Why it opened, in a sentence shown above the checklist; null for none. */
  reason: string | null;
}

let connect: ConnectRequest | null = null;
let run: PipelineId | null = null;

export function requestConnect(request: ConnectRequest): void {
  connect = request;
}

/** The waiting request for this pipeline, once; null when there's none. */
export function takeConnectRequest(pipelineId: PipelineId): ConnectRequest | null {
  if (connect?.pipelineId !== pipelineId) return null;
  const taken = connect;
  connect = null;
  return taken;
}

export function requestRun(pipelineId: PipelineId): void {
  run = pipelineId;
}

/** True once when a run was asked for this pipeline. */
export function takeRunRequest(pipelineId: PipelineId): boolean {
  if (run !== pipelineId) return false;
  run = null;
  return true;
}
