import type { SuiteId, WorkflowInfo } from '@dashagent/types';
import { useEffect, useState } from 'react';
import { call, listen } from '@/lib/data';

const cache = new Map<SuiteId, Promise<WorkflowInfo[] | null>>();

/**
 * A suite's workflows, for naming a run's workflow where only the run is known (a run card in the chat). Callers
 * that hold the suite pass `known` and nothing is fetched. One fetch per suite, dropped when suites change.
 */
export function useWorkflows(suiteId: SuiteId, known: WorkflowInfo[] | null | undefined): WorkflowInfo[] | null {
  const [fetched, setFetched] = useState<WorkflowInfo[] | null>(null);
  useEffect(() => {
    if (known !== undefined) return;
    let live = true;
    const load = () => {
      let pending = cache.get(suiteId);
      if (!pending) {
        pending = call('suites.get', { suiteId }).then(
          (suite) => suite.workflows ?? null,
          () => null,
        );
        cache.set(suiteId, pending);
      }
      void pending.then((list) => live && setFetched(list));
    };
    load();
    const stop = listen((event) => {
      if (event.name !== 'suites.changed') return;
      cache.delete(suiteId);
      load();
    });
    return () => {
      live = false;
      stop();
    };
  }, [suiteId, known]);
  return known !== undefined ? known : fetched;
}
