import type { ActivityItem, AttentionItem } from '@halfdesk/types';
import { useEffect, useMemo, useState } from 'react';
import { useAttention } from '@/attention/use-attention';
import { call, listen, useDataMode } from '@/lib/data';
import { ofThisWindow } from '@/lib/suite-window';

/**
 * The agents at work right now, across steps, orchestrators, chats, jobs and agent tests (`activity.list`, kept
 * current by `activity.changed`), each with its model's name (M6b). Null until the first answer.
 */
export function useActivity(): ActivityItem[] | null {
  const mode = useDataMode();
  const [items, setItems] = useState<ActivityItem[] | null>(null);
  useEffect(() => {
    let live = true;
    let fresh = false;
    setItems(null);
    const stop = listen((event) => {
      if (event.name !== 'activity.changed') return;
      fresh = true;
      setItems(ofThisWindow(event.payload));
    });
    call('activity.list', {}).then(
      (list) => live && !fresh && setItems(ofThisWindow(list)),
      () => live && !fresh && setItems([]),
    );
    return () => {
      live = false;
      stop();
    };
  }, [mode]);
  return items;
}

/** What a run waits on the user for: its gates and its agents' permission and question cards. */
export const isRunWaiting = (item: AttentionItem): boolean => (item.kind === 'gate' || item.kind === 'request') && item.runId !== null;

/** A gate's step, from its id (`gate:<runId>:<stepId>`, where the step id may hold colons itself). */
export function gateStep(item: AttentionItem): string | null {
  const prefix = `gate:${item.runId}:`;
  return item.kind === 'gate' && item.id.startsWith(prefix) ? item.id.slice(prefix.length) : null;
}

export function useWaitingRuns(): AttentionItem[] {
  const items = useAttention();
  return useMemo(() => (items ?? []).filter(isRunWaiting), [items]);
}
