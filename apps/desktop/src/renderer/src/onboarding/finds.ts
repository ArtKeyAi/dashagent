import type { McpFind } from '@dashagent/types';
import { useEffect, useReducer } from 'react';
import { call, listen } from '@/lib/data';

/**
 * "Find it for me" searches, kept while the app runs. A search goes on when the Setup tab closes and there's no call
 * that lists them, so Connect remembers each pipeline's latest search per need, follows `mcp.findChanged`, and reads
 * a remembered search again when it opens.
 */

const latest = new Map<string, McpFind>();
const subscribers = new Set<() => void>();
const waiters = new Map<string, Array<(find: McpFind) => void>>();
const keyOf = (pipelineId: string, need: string) => `${pipelineId}\n${need}`;

/** Takes a newer state of a search. An event can beat the call that started it, and a late older search never wins. */
function put(find: McpFind, onlyIfNew = false) {
  const key = keyOf(find.pipelineId, find.need);
  const current = latest.get(key);
  if (current && current.id !== find.id && current.startedAt > find.startedAt) return;
  if (onlyIfNew && current?.id === find.id) return;
  latest.set(key, find);
  if (find.status !== 'searching') {
    for (const resolve of waiters.get(find.id) ?? []) resolve(find);
    waiters.delete(find.id);
  }
  for (const notify of subscribers) notify();
}

export function findOf(pipelineId: string, need: string): McpFind | null {
  return latest.get(keyOf(pipelineId, need)) ?? null;
}

/** Starts a search for a need; its progress arrives as `mcp.findChanged`. */
export async function startFind(pipelineId: string, need: string): Promise<McpFind> {
  const find = await call('mcp.find', { pipelineId, need });
  put(find, true);
  return findOf(pipelineId, need) ?? find;
}

/** Replaces the remembered search with the orchestrator's answer to an action on it. */
export function updateFind(find: McpFind, change: Partial<McpFind>) {
  const current = findOf(find.pipelineId, find.need);
  if (current?.id === find.id) put({ ...current, ...change });
}

/**
 * Resolves when the search stops searching. It also asks every few seconds, so a missed event can't leave a run of
 * Connect everything waiting for ever; a search the orchestrator stops knowing (three failed asks) counts as failed.
 */
export function settled(find: McpFind): Promise<McpFind> {
  const current = findOf(find.pipelineId, find.need);
  if (current?.id === find.id && current.status !== 'searching') return Promise.resolve(current);
  return new Promise((resolve) => {
    let misses = 0;
    const poll = setInterval(() => {
      void call('mcp.findGet', { findId: find.id }).then(
        (next) => put(next),
        (cause: unknown) => {
          misses += 1;
          if (misses < 3) return;
          const failed: McpFind = { ...find, status: 'failed', error: `The search stopped answering: ${cause instanceof Error ? cause.message : String(cause)}` };
          put(failed);
          // A newer search for the need may have taken its place; whoever waits on this one still hears.
          for (const wake of waiters.get(find.id) ?? []) wake(failed);
          waiters.delete(find.id);
        },
      );
    }, 4000);
    waiters.set(find.id, [
      ...(waiters.get(find.id) ?? []),
      (done) => {
        clearInterval(poll);
        resolve(done);
      },
    ]);
  });
}

/** The latest search for each of the pipeline's needs, kept current. */
export function useFinds(pipelineId: string): Record<string, McpFind> {
  const [, rerender] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    subscribers.add(rerender);
    const stop = listen((event) => {
      if (event.name === 'mcp.findChanged' && event.payload.pipelineId === pipelineId) put(event.payload);
    });
    // A search that was going on, or waiting as a card, when the tab closed: read where it is now.
    for (const find of latest.values()) {
      if (find.pipelineId !== pipelineId || (find.status !== 'searching' && find.status !== 'proposed')) continue;
      void call('mcp.findGet', { findId: find.id }).then(
        (next) => put(next),
        () => {
          latest.delete(keyOf(find.pipelineId, find.need));
          rerender();
        },
      );
    }
    return () => {
      subscribers.delete(rerender);
      stop();
    };
  }, [pipelineId]);
  return Object.fromEntries([...latest.values()].filter((find) => find.pipelineId === pipelineId).map((find) => [find.need, find]));
}
