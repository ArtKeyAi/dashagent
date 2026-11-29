import type { RunInfo } from '@dashagent/types';
import type { Resource } from './hooks';

/**
 * M6d: every active run of the suite, plus those that finished in the last minute, surviving remounts and reloads.
 * Filled by task 5 (with the `useRun().lead` fix); empty until then.
 */
export function useActiveRuns(): Resource<RunInfo[]> {
  return { data: [], error: null, loading: false, refresh: () => {} };
}
