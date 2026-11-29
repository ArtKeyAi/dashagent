import type { SuiteId } from '@dashagent/types';

/**
 * Asks a suite's page to show Connect, or to start a run, from somewhere that isn't on that page yet: the review
 * after Accept opens the suite with Connect in its Setup tab, or with a run starting once Connect is done. The page
 * takes the request when it mounts, so a request for a suite that never opens just waits and is replaced.
 */

export interface ConnectRequest {
  suiteId: SuiteId;
  /** The row to focus, for example the first missing one after a refused run. */
  focus: string | null;
  /** Why it opened, in a sentence shown above the checklist; null for none. */
  reason: string | null;
}

let connect: ConnectRequest | null = null;
let run: SuiteId | null = null;

export function requestConnect(request: ConnectRequest): void {
  connect = request;
}

/** The waiting request for this suite, once; null when there's none. */
export function takeConnectRequest(suiteId: SuiteId): ConnectRequest | null {
  if (connect?.suiteId !== suiteId) return null;
  const taken = connect;
  connect = null;
  return taken;
}

export function requestRun(suiteId: SuiteId): void {
  run = suiteId;
}

/** True once when a run was asked for this suite. */
export function takeRunRequest(suiteId: SuiteId): boolean {
  if (run !== suiteId) return false;
  run = null;
  return true;
}
