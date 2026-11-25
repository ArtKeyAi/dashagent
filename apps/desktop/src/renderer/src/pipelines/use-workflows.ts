import type { PipelineId, WorkflowInfo } from '@dashagent/types';
import { useEffect, useState } from 'react';
import { call, listen } from '@/lib/data';

const cache = new Map<PipelineId, Promise<WorkflowInfo[] | null>>();

/**
 * A pipeline's workflows, for naming a run's workflow where only the run is known (a run card in the chat). Callers
 * that hold the pipeline pass `known` and nothing is fetched. One fetch per pipeline, dropped when pipelines change.
 */
export function useWorkflows(pipelineId: PipelineId, known: WorkflowInfo[] | null | undefined): WorkflowInfo[] | null {
  const [fetched, setFetched] = useState<WorkflowInfo[] | null>(null);
  useEffect(() => {
    if (known !== undefined) return;
    let live = true;
    const load = () => {
      let pending = cache.get(pipelineId);
      if (!pending) {
        pending = call('pipelines.get', { pipelineId }).then(
          (pipeline) => pipeline.workflows ?? null,
          () => null,
        );
        cache.set(pipelineId, pending);
      }
      void pending.then((list) => live && setFetched(list));
    };
    load();
    const stop = listen((event) => {
      if (event.name !== 'pipelines.changed') return;
      cache.delete(pipelineId);
      load();
    });
    return () => {
      live = false;
      stop();
    };
  }, [pipelineId, known]);
  return known !== undefined ? known : fetched;
}
