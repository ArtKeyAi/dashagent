import type { ContextInfo, ContextScope, PipelineId, StepContextSummary } from '@dashagent/types';
import { useCallback, useEffect, useRef, useState } from 'react';
import { call, errorMessage, listen } from '@/lib/data';

/** A stable key for a scope: effects and components key on it, not on the scope object. */
export function scopeKey(scope: ContextScope): string {
  if (scope.kind === 'app') return 'app';
  if (scope.kind === 'pipeline') return `pipeline:${scope.pipelineId}`;
  return `step:${scope.pipelineId}:${scope.agent}`;
}

/** A change in `changed` reaches what a step in `scope` gets: the same scope, or one it inherits from. */
export function affects(changed: ContextScope, scope: ContextScope): boolean {
  if (changed.kind === 'app') return true;
  if (scope.kind === 'app' || changed.pipelineId !== scope.pipelineId) return false;
  if (changed.kind === 'pipeline') return true;
  return scope.kind === 'step' && changed.agent === scope.agent;
}

/**
 * One scope's context, kept current: read again on `context.changed` for this scope or one it inherits (its `sent`
 * counts theirs), and on `history.changed` for its pipeline (an undo). Answers that arrive after a newer one are dropped.
 */
export function useContextInfo(scope: ContextScope) {
  const key = scopeKey(scope);
  const [info, setInfo] = useState<ContextInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;

  const load = useCallback(() => {
    const seq = ++latest.current;
    call('context.get', { scope: scopeRef.current }).then(
      (next) => {
        if (seq !== latest.current) return;
        setInfo(next);
        setError(null);
      },
      (cause: unknown) => {
        if (seq === latest.current) setError(errorMessage(cause));
      },
    );
  }, []);

  /** An answer from a change made here (it's newer than any read in flight). */
  const apply = useCallback((next: ContextInfo) => {
    latest.current++;
    setInfo(next);
    setError(null);
  }, []);

  useEffect(() => {
    setInfo(null);
    setError(null);
    load();
    const pipelineId = scopeRef.current.kind === 'app' ? null : scopeRef.current.pipelineId;
    return listen((event) => {
      if (event.name === 'context.changed' && affects(event.payload.scope, scopeRef.current)) load();
      else if (event.name === 'history.changed' && pipelineId !== null && event.payload.pipelineId === pipelineId) load();
    });
  }, [key, load]);

  return { info, error, reload: load, apply };
}

/** Which of a pipeline's subagents have step context, kept current like `useContextInfo`. */
export function useStepSummaries(pipelineId: PipelineId) {
  const [steps, setSteps] = useState<StepContextSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);

  const load = useCallback(() => {
    const seq = ++latest.current;
    call('context.steps', { pipelineId }).then(
      (next) => {
        if (seq !== latest.current) return;
        setSteps(next);
        setError(null);
      },
      (cause: unknown) => {
        if (seq === latest.current) setError(errorMessage(cause));
      },
    );
  }, [pipelineId]);

  useEffect(() => {
    load();
    return listen((event) => {
      if (event.name === 'context.changed' && event.payload.scope.kind === 'step' && event.payload.scope.pipelineId === pipelineId) load();
      else if (event.name === 'history.changed' && event.payload.pipelineId === pipelineId) load();
    });
  }, [pipelineId, load]);

  return { steps, error, reload: load };
}
