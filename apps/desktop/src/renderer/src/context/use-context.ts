import type { ContextInfo, ContextScope, SuiteId, StepContextSummary } from '@dashagent/types';
import { useCallback, useEffect, useRef, useState } from 'react';
import { call, errorMessage, listen } from '@/lib/data';

/** A stable key for a scope: effects and components key on it, not on the scope object. */
export function scopeKey(scope: ContextScope): string {
  if (scope.kind === 'app') return 'app';
  if (scope.kind === 'suite') return `suite:${scope.suiteId}`;
  return `step:${scope.suiteId}:${scope.agent}`;
}

/** A change in `changed` reaches what a step in `scope` gets: the same scope, or one it inherits from. */
export function affects(changed: ContextScope, scope: ContextScope): boolean {
  if (changed.kind === 'app') return true;
  if (scope.kind === 'app' || changed.suiteId !== scope.suiteId) return false;
  if (changed.kind === 'suite') return true;
  return scope.kind === 'step' && changed.agent === scope.agent;
}

/**
 * One scope's context, kept current: read again on `context.changed` for this scope or one it inherits (its `sent`
 * counts theirs), and on `history.changed` for its suite (an undo). Answers that arrive after a newer one are dropped.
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
    const suiteId = scopeRef.current.kind === 'app' ? null : scopeRef.current.suiteId;
    return listen((event) => {
      if (event.name === 'context.changed' && affects(event.payload.scope, scopeRef.current)) load();
      else if (event.name === 'history.changed' && suiteId !== null && event.payload.suiteId === suiteId) load();
    });
  }, [key, load]);

  return { info, error, reload: load, apply };
}

/** Which of a suite's subagents have step context, kept current like `useContextInfo`. */
export function useStepSummaries(suiteId: SuiteId) {
  const [steps, setSteps] = useState<StepContextSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);

  const load = useCallback(() => {
    const seq = ++latest.current;
    call('context.steps', { suiteId }).then(
      (next) => {
        if (seq !== latest.current) return;
        setSteps(next);
        setError(null);
      },
      (cause: unknown) => {
        if (seq === latest.current) setError(errorMessage(cause));
      },
    );
  }, [suiteId]);

  useEffect(() => {
    load();
    return listen((event) => {
      if (event.name === 'context.changed' && event.payload.scope.kind === 'step' && event.payload.scope.suiteId === suiteId) load();
      else if (event.name === 'history.changed' && event.payload.suiteId === suiteId) load();
    });
  }, [suiteId, load]);

  return { steps, error, reload: load };
}
