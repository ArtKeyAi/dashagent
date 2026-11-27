import type { PipelineId, Suggestion } from '@dashagent/types';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { call, errorMessage, listen } from '@/lib/data';

/** What the frame's hello carries while it runs a suggestion's draft (`HelloMessage.draft`). */
export interface FrameDraft {
  suggestionId: string;
  title: string;
}

/** A draft the frame should run: the suggestion, and what makes it load again (a revision or a rebased build). */
export interface ShownDraft extends FrameDraft {
  version: string;
}

/** Something to say about a suggestion after it left the bar: its draft broke in the frame, or Accept was refused. */
export interface SuggestionNotice {
  id: string;
  kind: 'failed' | 'refused';
  title: string;
  message: string;
}

/** How long the accepted draft stays on screen at most while the dashboard's own new build is on its way. */
const HOLD_MS = 10_000;

/** A pipeline's suggestions (`suggestions.list`: waiting first, oldest first), kept current by `suggestions.changed`. */
export function useSuggestions(pipelineId: PipelineId) {
  const [list, setList] = useState<Suggestion[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Only the newest answer counts: a slow one mustn't overwrite a newer list.
  const asked = useRef(0);

  const reload = useCallback(async (): Promise<Suggestion[] | null> => {
    const ask = ++asked.current;
    try {
      const next = await call('suggestions.list', { pipelineId });
      if (ask === asked.current) {
        setList(next);
        setError(null);
      }
      return next;
    } catch (cause) {
      if (ask === asked.current) setError(errorMessage(cause));
      return null;
    }
  }, [pipelineId]);

  useEffect(() => {
    setList(null);
    const stop = listen((event) => {
      if (event.name === 'suggestions.changed' && event.payload.pipelineId === pipelineId) void reload();
    });
    void reload();
    return () => {
      asked.current += 1;
      stop();
    };
  }, [pipelineId, reload]);

  /** An action's answer, shown at once; the event that follows reloads the list anyway. */
  const put = useCallback(
    (next: Suggestion) => setList((current) => current && current.map((item) => (item.id === next.id ? next : item))),
    [],
  );

  return { list, error, reload, put };
}

export function draftOf(suggestion: Suggestion): ShownDraft | null {
  if (!suggestion.buildId) return null;
  return { suggestionId: suggestion.id, title: suggestion.title, version: `${suggestion.id}-${suggestion.buildId}-${suggestion.revision}` };
}

/**
 * The dashboard page's side of suggested updates (M6b decision 6): which waiting suggestion is current, the draft the
 * frame runs, and Accept, Discard and the draft's failure in the frame.
 * - While any suggestion waits, the frame runs the current one's draft; with none, the dashboard's own build.
 * - Discard swaps back at once: the suggestion is set aside before the call returns, and comes back with the error
 *   if the call fails.
 * - A draft that was on screen and got accepted (here, from the chat card or by the chat agent) stays on screen until
 *   the dashboard's new build arrives, so the user never sees the old build in between.
 * - A draft that reports an error in the frame is marked failed (`suggestions.fail`), with a notice.
 */
export function useSuggestionFlow(pipelineId: PipelineId, buildId: string | null) {
  const { list, reload, put } = useSuggestions(pipelineId);
  const [aside, setAside] = useState<ReadonlySet<string>>(() => new Set());
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [busy, setBusy] = useState<{ id: string; action: 'accept' | 'discard' } | null>(null);
  const [errors, setErrors] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [notices, setNotices] = useState<SuggestionNotice[]>([]);
  // The draft on screen and the dashboard build it was drafted over; the accepted one while it's held.
  const [held, setHeld] = useState<{ draft: ShownDraft; build: string | null } | null>(null);
  const [lastShown, setLastShown] = useState<{ draft: ShownDraft; build: string | null } | null>(null);
  // Where the current one sat, so the bar stays at the same place when it leaves.
  const place = useRef(0);

  const pending = useMemo(() => (list ?? []).filter((s) => s.state === 'pending' && !aside.has(s.id)), [list, aside]);
  let index = pending.findIndex((s) => s.id === currentId);
  if (index < 0 && pending.length > 0) index = Math.min(place.current, pending.length - 1);
  const current = index >= 0 ? pending[index]! : null;
  useEffect(() => {
    if (index >= 0) place.current = index;
  }, [index]);

  const live = current ? draftOf(current) : null;
  // Accepted while on screen, before the dashboard's new build: hold it. This runs during render, so the frame never
  // starts loading the old build in between.
  const toHold =
    !held &&
    lastShown &&
    lastShown.build === buildId &&
    lastShown.draft.suggestionId !== live?.suggestionId &&
    list?.find((s) => s.id === lastShown.draft.suggestionId)?.state === 'accepted'
      ? lastShown
      : null;
  if (toHold) setHeld(toHold);
  const holding = held ?? toHold;
  const shown = holding?.draft ?? live;
  // The build is the one the draft first showed over: if the dashboard's build changes before the accept lands, the
  // new build already has it, and nothing is held.
  if (!holding && shown?.version !== lastShown?.draft.version) {
    setLastShown(shown ? { draft: shown, build: buildId } : null);
  }

  useEffect(() => {
    if (!held) return;
    const release = () => {
      setHeld(null);
      setLastShown(null);
    };
    if (buildId !== held.build) {
      release();
      return;
    }
    const timer = window.setTimeout(release, HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [held, buildId]);

  const setError = (id: string, message: string | null) =>
    setErrors((current) => {
      const next = new Map(current);
      if (message) next.set(id, message);
      else next.delete(id);
      return next;
    });
  const addNotice = (notice: Omit<SuggestionNotice, 'id'>) =>
    setNotices((current) => [...current.filter((n) => n.title !== notice.title || n.kind !== notice.kind), { ...notice, id: `${notice.kind}-${Date.now()}` }]);

  /** After a refused action: an error beside it if it still waits, else a notice (it left the bar, outdated for one). */
  const refused = async (suggestion: Suggestion, cause: unknown) => {
    const message = errorMessage(cause);
    const fresh = await reload();
    if (fresh?.find((s) => s.id === suggestion.id)?.state === 'pending') {
      setCurrentId(suggestion.id);
      setError(suggestion.id, message);
    } else {
      addNotice({ kind: 'refused', title: suggestion.title, message });
    }
  };

  const accept = async (suggestion: Suggestion) => {
    setBusy({ id: suggestion.id, action: 'accept' });
    setError(suggestion.id, null);
    try {
      const result = await call('suggestions.accept', { suggestionId: suggestion.id });
      put(result);
      if (result.state !== 'accepted' && result.state !== 'pending') addNotice({ kind: 'refused', title: suggestion.title, message: result.error ?? 'It wasn’t applied.' });
    } catch (cause) {
      await refused(suggestion, cause);
    } finally {
      setBusy(null);
    }
  };

  const discard = async (suggestion: Suggestion) => {
    setBusy({ id: suggestion.id, action: 'discard' });
    setError(suggestion.id, null);
    setAside((current) => new Set(current).add(suggestion.id));
    try {
      put(await call('suggestions.discard', { suggestionId: suggestion.id }));
    } catch (cause) {
      await refused(suggestion, cause);
    } finally {
      setAside((current) => {
        const next = new Set(current);
        next.delete(suggestion.id);
        return next;
      });
      setBusy(null);
    }
  };

  /**
   * The frame says a draft broke. A waiting one is set aside at once (the frame swaps back) and marked failed
   * (`suggestions.fail`), with a notice; if that call fails, it stays set aside for this session. One already set
   * aside or decided says nothing more. False only for the accepted draft on hold: that code is the dashboard's own
   * now, and so is the error.
   */
  const fail = (draft: FrameDraft, message: string): boolean => {
    if (held?.draft.suggestionId === draft.suggestionId) return false;
    const suggestion = pending.find((s) => s.id === draft.suggestionId);
    if (suggestion) {
      setAside((current) => new Set(current).add(suggestion.id));
      addNotice({ kind: 'failed', title: suggestion.title, message });
      call('suggestions.fail', { suggestionId: suggestion.id, error: message.slice(0, 2000) }).then(put, () => {});
    }
    return true;
  };

  const step = (delta: 1 | -1) => {
    const next = pending[index + delta];
    if (next) setCurrentId(next.id);
  };

  return {
    pending,
    current,
    index,
    shown,
    busy,
    error: current ? (errors.get(current.id) ?? null) : null,
    notices,
    dismissNotice: (id: string) => setNotices((current) => current.filter((n) => n.id !== id)),
    step,
    accept,
    discard,
    fail,
  };
}

export type SuggestionFlow = ReturnType<typeof useSuggestionFlow>;

/** What Adjust in chat puts in the message box. */
export function adjustText(title: string): string {
  return `About the suggestion “${title}”: `;
}
