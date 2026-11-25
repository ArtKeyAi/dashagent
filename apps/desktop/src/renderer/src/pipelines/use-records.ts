import type { CollectionInfo, PipelineId, RecordHistoryEntry, RecordProblem, RecordRow } from '@dashagent/types';
import { useCallback, useEffect, useRef, useState } from 'react';
import { call, errorMessage, listen } from '@/lib/data';

/** Rows fetched per page. A collection can hold thousands; only what the user pages to is ever mounted. */
export const PAGE = 50;

/** A pipeline's collections with their row counts, kept current by `records.changed`. */
export function useCollections(pipelineId: PipelineId) {
  const [collections, setCollections] = useState<CollectionInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    const load = () =>
      call('records.collections', { pipelineId }).then(
        (list) => {
          if (!live) return;
          setCollections(list);
          setError(null);
        },
        (cause: unknown) => live && setError(errorMessage(cause)),
      );
    void load();
    const stop = listen((event) => {
      if (event.name === 'records.changed' && event.payload.pipelineId === pipelineId) void load();
    });
    return () => {
      live = false;
      stop();
    };
  }, [pipelineId, attempt]);
  return { collections, error, retry: () => setAttempt((n) => n + 1) };
}

/**
 * One collection's rows, newest change first, a page at a time. A change to the collection reads the rows shown so far
 * again, so the list never jumps back to the first page.
 */
export function useRecordPages(pipelineId: PipelineId, collection: string) {
  const [rows, setRows] = useState<RecordRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [next, setNext] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [problems, setProblems] = useState<RecordProblem[]>([]);
  const [attempt, setAttempt] = useState(0);
  const shown = useRef(PAGE);

  useEffect(() => {
    let live = true;
    shown.current = PAGE;
    setRows(null);
    setError(null);
    if (!collection) return;
    const load = () =>
      call('records.list', { pipelineId, collection, limit: Math.min(1000, shown.current) }).then(
        (page) => {
          if (!live) return;
          setRows(page.rows);
          setNext(page.next);
          setTotal(page.total);
          setError(null);
        },
        (cause: unknown) => live && setError(errorMessage(cause)),
      );
    void load();
    call('records.problems', { pipelineId, collection }).then(
      (list) => live && setProblems(list),
      () => live && setProblems([]),
    );
    const stop = listen((event) => {
      if (event.name === 'records.changed' && event.payload.pipelineId === pipelineId && event.payload.collection === collection) void load();
    });
    return () => {
      live = false;
      stop();
    };
  }, [pipelineId, collection, attempt]);

  const more = useCallback(async () => {
    if (!next || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await call('records.list', { pipelineId, collection, limit: PAGE, cursor: next });
      setRows((current) => [...(current ?? []), ...page.rows]);
      setNext(page.next);
      setTotal(page.total);
      shown.current += page.rows.length;
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setLoadingMore(false);
    }
  }, [pipelineId, collection, next, loadingMore]);

  return { rows, total, next, more, loadingMore, error, problems, retry: () => setAttempt((n) => n + 1) };
}

/** One row and its history, oldest change first, followed live. */
export function useRecord(pipelineId: PipelineId, collection: string, id: string) {
  const [row, setRow] = useState<RecordRow | null>(null);
  const [history, setHistory] = useState<RecordHistoryEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    const load = () => {
      call('records.get', { pipelineId, collection, id }).then(
        (next) => {
          if (!live) return;
          setRow(next);
          setGone(false);
        },
        // A row that was deleted still has its history; the view says it's gone.
        () => live && setGone(true),
      );
      call('records.history', { pipelineId, collection, id }).then(
        (entries) => {
          if (!live) return;
          setHistory(entries);
          setError(null);
        },
        (cause: unknown) => live && setError(errorMessage(cause)),
      );
    };
    load();
    const stop = listen((event) => {
      if (event.name === 'records.changed' && event.payload.pipelineId === pipelineId && event.payload.collection === collection) load();
    });
    return () => {
      live = false;
      stop();
    };
  }, [pipelineId, collection, id, attempt]);
  return { row, history, error, gone, retry: () => setAttempt((n) => n + 1) };
}
