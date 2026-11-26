import type { AttentionItem, PipelineId } from '@dashagent/types';
import { useEffect, useMemo, useState } from 'react';
import { call, listen, useDataMode } from '@/lib/data';

/**
 * What waits for you across every pipeline, oldest first (`attention.list`, kept current by `attention.changed`). Used
 * by the top bar, the pipeline list and the proposal popup, which live outside a page's data scope, so it follows the
 * development data switch itself.
 */
export function useAttention(): AttentionItem[] | null {
  const mode = useDataMode();
  const [items, setItems] = useState<AttentionItem[] | null>(null);
  useEffect(() => {
    let live = true;
    let fresh = false;
    setItems(null);
    const stop = listen((event) => {
      if (event.name !== 'attention.changed') return;
      fresh = true;
      setItems(event.payload);
    });
    call('attention.list', {}).then(
      (list) => live && !fresh && setItems(list),
      () => live && !fresh && setItems([]),
    );
    return () => {
      live = false;
      stop();
    };
  }, [mode]);
  return items;
}

/**
 * The pipelines with a run waiting for you (a gate or a step's card), in any run, not only the latest. Proposals,
 * failed fires, safety changes and chat reviews count in the top bar, not here.
 */
export function useWaitingPipelines(): ReadonlySet<PipelineId> {
  const items = useAttention();
  return useMemo(
    () => new Set((items ?? []).filter((item) => item.kind === 'gate' || item.kind === 'request').map((item) => item.pipelineId)),
    [items],
  );
}
