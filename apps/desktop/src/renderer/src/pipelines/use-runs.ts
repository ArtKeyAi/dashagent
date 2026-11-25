import type { AgentEvent, PipelineId, RunId, RunInfo, StepEstimate } from '@dashagent/types';
import { useCallback, useEffect, useRef, useState } from 'react';
import { call, errorMessage, listen } from '@/lib/data';

/**
 * Live run data. Each hook subscribes to `runs.event` before it fetches, and a snapshot from an event always beats a
 * fetch that answers later, so a run that moves while the page loads never shows an older state.
 */

/** One run, followed live. `activity` is what each running step's agent is doing right now (its latest tool). */
export function useRun(runId: RunId, initial?: RunInfo) {
  const [run, setRun] = useState<RunInfo | null>(initial?.id === runId ? initial : null);
  const [error, setError] = useState<string | null>(null);
  const [activity, setActivity] = useState<Record<string, string>>({});
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let fresh = false;
    const stop = listen((event) => {
      if (event.name !== 'runs.event' || event.payload.runId !== runId) return;
      const update = event.payload.event;
      if (update.type === 'run') {
        fresh = true;
        setRun(update.run);
        setError(null);
      } else {
        setActivity((current) => foldActivity(current, update.stepId, update.event));
      }
    });
    call('runs.get', { runId }).then(
      (result) => {
        if (cancelled || fresh) return;
        setRun(result);
        setError(null);
      },
      (cause: unknown) => {
        if (!cancelled && !fresh) setError(errorMessage(cause));
      },
    );
    return () => {
      cancelled = true;
      stop();
    };
  }, [runId, attempt]);

  const retry = useCallback(() => {
    setError(null);
    setAttempt((n) => n + 1);
  }, []);

  return { run, error, activity, retry, setRun };
}

function foldActivity(current: Record<string, string>, stepId: string, event: AgentEvent): Record<string, string> {
  if (event.type === 'tool' && event.status === 'running') return { ...current, [stepId]: event.title };
  if (event.type === 'turnEnd' || event.type === 'exit') {
    const { [stepId]: _ended, ...rest } = current;
    return rest;
  }
  return current;
}

/** A pipeline's runs, newest first, kept current by events. */
export function useRuns(pipelineId: PipelineId) {
  const [runs, setRuns] = useState<RunInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const updated = useRef(new Map<RunId, RunInfo>());

  useEffect(() => {
    let cancelled = false;
    updated.current = new Map();
    const stop = listen((event) => {
      if (event.name !== 'runs.event' || event.payload.pipelineId !== pipelineId || event.payload.event.type !== 'run') return;
      const run = event.payload.event.run;
      updated.current.set(run.id, run);
      setRuns((current) => (current ? upsert(current, run) : current));
    });
    call('runs.list', { pipelineId }).then(
      (list) => {
        if (cancelled) return;
        let merged = list.map((run) => updated.current.get(run.id) ?? run);
        for (const run of updated.current.values()) merged = upsert(merged, run);
        setRuns(merged);
        setError(null);
      },
      (cause: unknown) => {
        if (!cancelled) setError(errorMessage(cause));
      },
    );
    return () => {
      cancelled = true;
      stop();
    };
  }, [pipelineId, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  /** Puts a run returned by a call (start, decide, undo) in place at once, before its event arrives. */
  const put = useCallback((run: RunInfo) => {
    updated.current.set(run.id, run);
    setRuns((current) => upsert(current ?? [], run));
  }, []);

  return { runs, error, retry, put };
}

function upsert(runs: RunInfo[], run: RunInfo): RunInfo[] {
  const index = runs.findIndex((r) => r.id === run.id);
  if (index >= 0) return runs.map((r, i) => (i === index ? run : r));
  return [run, ...runs].sort((a, b) => b.number - a.number);
}

/** The next run's expected cost per step. Fetched again when `version` changes (a run finished, a setting changed). */
export function useEstimate(pipelineId: PipelineId, version: string) {
  const [estimates, setEstimates] = useState<StepEstimate[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    call('runs.estimate', { pipelineId }).then(
      (result) => !cancelled && setEstimates(result),
      () => !cancelled && setEstimates([]),
    );
    return () => {
      cancelled = true;
    };
  }, [pipelineId, version]);
  return estimates;
}

/** The current time, ticking every second while `active`, for elapsed times. */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}
