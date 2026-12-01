import type { DevLogEntry, DevStatus, SuiteId } from '@dashagent/types';
import { useCallback, useEffect, useRef, useState } from 'react';
import { call, errorMessage, listen, useDataMode } from '@/lib/data';

/**
 * M8b: a suite's developer mode, as the orchestrator says it is (`dev.status`, then `dev.changed`), and turning it on
 * or off. Null until the first answer, and for a suite the orchestrator doesn't know.
 */
export function useDevMode(suiteId: SuiteId) {
  const [status, setStatus] = useState<DevStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dataMode = useDataMode();

  useEffect(() => {
    let live = true;
    setStatus(null);
    const stop = listen((event) => {
      if (event.name === 'dev.changed' && event.payload.suiteId === suiteId) setStatus(event.payload);
    });
    call('dev.status', { suiteId }).then(
      (next) => live && setStatus(next),
      () => live && setStatus(null),
    );
    return () => {
      live = false;
      stop();
    };
  }, [suiteId, dataMode]);

  const set = useCallback(
    async (on: boolean) => {
      setBusy(true);
      setError(null);
      try {
        setStatus(await call(on ? 'dev.start' : 'dev.stop', { suiteId }));
      } catch (cause) {
        setError(errorMessage(cause));
      } finally {
        setBusy(false);
      }
    },
    [suiteId],
  );

  return { status, busy, error, set };
}

/** The most entries the panel keeps; older ones drop off the top. */
const KEPT = 1000;

/** Entries from before Clear stay hidden while the app runs (Clear only clears the view; the log file keeps them). */
const clearedAt = new Map<SuiteId, string>();

export interface ShownEntry {
  key: number;
  entry: DevLogEntry;
  /** Arrived while the panel was open, so it fades in. */
  live: boolean;
}

/** The suite's developer log, the last entries first read with `dev.log`, then live through `dev.entry`. */
export function useDevLog(suiteId: SuiteId, on: boolean) {
  const [entries, setEntries] = useState<ShownEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cleared, setCleared] = useState(() => clearedAt.get(suiteId) ?? '');
  const counter = useRef(0);
  const dataMode = useDataMode();

  useEffect(() => {
    let live = true;
    let loaded = false;
    // Entries that arrive before the first read answers wait here.
    const early: ShownEntry[] = [];
    const add = (entry: DevLogEntry, isLive: boolean): ShownEntry => ({ key: ++counter.current, entry, live: isLive });
    const stop = listen((event) => {
      if (event.name !== 'dev.entry' || event.payload.suiteId !== suiteId) return;
      const shown = add(event.payload.entry, true);
      if (!loaded) {
        early.push(shown);
        return;
      }
      setEntries((current) => {
        const next = [...(current ?? []), shown];
        return next.length > KEPT ? next.slice(-KEPT) : next;
      });
    });
    setError(null);
    call('dev.log', { suiteId, tail: 500 }).then(
      ({ entries: read }) => {
        if (!live) return;
        loaded = true;
        // An entry that arrived meanwhile may be in both: keep the read ones, then only the newer live ones.
        const last = read.at(-1)?.t ?? '';
        setEntries([...read.map((entry) => add(entry, false)), ...early.filter((item) => item.entry.t > last)]);
      },
      (cause: unknown) => {
        if (!live) return;
        loaded = true;
        setError(errorMessage(cause));
        setEntries([...early]);
      },
    );
    return () => {
      live = false;
      stop();
    };
  }, [suiteId, on, dataMode]);

  const clear = useCallback(() => {
    const last = entries?.at(-1)?.entry.t ?? new Date().toISOString();
    clearedAt.set(suiteId, last);
    setCleared(last);
  }, [entries, suiteId]);

  const shown = entries?.filter((item) => item.entry.t > cleared) ?? null;
  return { entries: shown, error, clear, hidden: (entries?.length ?? 0) - (shown?.length ?? 0) };
}
