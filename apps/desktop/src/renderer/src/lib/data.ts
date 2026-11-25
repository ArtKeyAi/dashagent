import { RpcError, type AppApi, type AppEvent, type MethodName, type OrchestratorStatus, type Params, type Result } from '@dashagent/types';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { onEvent, request } from './api';

/**
 * Where the Agents and Environment pages get their data. In production this is always the app API.
 * In development a switch can swap in demo data, so every state can be designed and checked before the
 * back end lands. The demo code is imported only behind `import.meta.env.DEV`, so production builds drop it.
 */

export type DataMode = 'live' | 'demo' | 'worst' | 'empty' | 'offline';
export const dataModes: Array<{ value: DataMode; label: string }> = [
  { value: 'live', label: 'Live' },
  { value: 'demo', label: 'Demo' },
  { value: 'worst', label: 'Worst case' },
  { value: 'empty', label: 'Empty' },
  { value: 'offline', label: 'Offline' },
];

const demo = import.meta.env.DEV ? import('./demo/backend') : null;

let mode: DataMode = import.meta.env.DEV ? modeFromUrl() : 'live';
const listeners = new Set<() => void>();

function modeFromUrl(): DataMode {
  const value = new URLSearchParams(window.location.search).get('data');
  return dataModes.some((m) => m.value === value) ? (value as DataMode) : 'live';
}

/** Development only. Kept in the URL (without navigating), so a reload keeps it. */
export function setDataMode(next: DataMode): void {
  if (!import.meta.env.DEV) return;
  mode = next;
  const url = new URL(window.location.href);
  if (next === 'live') url.searchParams.delete('data');
  else url.searchParams.set('data', next);
  window.history.replaceState(null, '', url);
  for (const listener of listeners) listener();
}

export function useDataMode(): DataMode {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => mode,
  );
}

// Told when a call finds the background service gone, so the service state is checked at once.
const unavailableListeners = new Set<() => void>();

export async function call<M extends MethodName<AppApi>>(
  method: M,
  params: Params<AppApi, M>,
): Promise<Result<AppApi, M>> {
  try {
    if (mode === 'live' || !demo) return await request(method, params);
    const backend = (await demo).backendFor(mode);
    return (await backend.request(method, params)) as Result<AppApi, M>;
  } catch (error) {
    if (isUnavailable(error)) for (const listener of unavailableListeners) listener();
    throw error;
  }
}

/** The background service isn't running (or stopped mid-call). */
export function isUnavailable(error: unknown): boolean {
  return error instanceof RpcError && error.code === 'unavailable';
}

export function listen(listener: (event: AppEvent) => void): () => void {
  if (mode === 'live' || !demo) return onEvent(listener);
  let stop: (() => void) | null = null;
  let stopped = false;
  const current = mode;
  void demo.then((module) => {
    if (!stopped) stop = module.backendFor(current).listen(listener);
  });
  return () => {
    stopped = true;
    stop?.();
  };
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Whether the background service is up, kept current by events. Pages show their "not running" state from this
 * rather than from failed calls, and reload when it comes back.
 */
export function useServiceRunning() {
  const [status, setStatus] = useState<OrchestratorStatus | null>(null);
  const [restarting, setRestarting] = useState(false);

  const keepNewest = useCallback((next: OrchestratorStatus) => {
    setStatus((current) => (current && current.since > next.since ? current : next));
  }, []);

  useEffect(() => {
    const check = () => void call('orchestrator.status', {}).then(keepNewest, () => {});
    const unsubscribe = listen((event) => {
      if (event.name === 'orchestrator.status') keepNewest(event.payload);
    });
    unavailableListeners.add(check);
    check();
    return () => {
      unsubscribe();
      unavailableListeners.delete(check);
    };
  }, [keepNewest]);

  const restart = useCallback(() => {
    setRestarting(true);
    call('orchestrator.restart', {})
      .then(keepNewest, () => {})
      .finally(() => setRestarting(false));
  }, [keepNewest]);

  const state = status?.state ?? null;
  // Unknown until the first answer: treat it as running, so the page doesn't flash a stopped state.
  const down = state === 'stopped' || state === 'failed';
  return { running: !down, starting: state === 'starting', restart, restarting, error: status?.error ?? null };
}
