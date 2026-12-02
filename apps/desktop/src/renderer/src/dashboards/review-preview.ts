import { isDashboardReview, type PendingReview, type SuiteId } from '@halfdesk/types';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { call, errorMessage, listen } from '@/lib/data';

/** How long a kept change's preview stays on screen at most while the dashboard's own new build is on its way. */
const HOLD_MS = 10_000;

/** Why the preview can't be trusted: it didn't load (it doesn't build), or it hit an error while running. */
export interface PreviewProblem {
  message: string;
  loaded: boolean;
}

/**
 * The dashboard page's side of a waiting chat change's preview: the suite's changes waiting for Keep or Discard (kept
 * current by `history.changed`), the one the frame previews, and Keep, Discard and Back to current.
 * - Back and Discard put the current dashboard back. Keep holds the preview on screen until the dashboard's new build
 *   arrives, so the old version never shows in between; the same when it's kept elsewhere (the chat card, the waiting
 *   list, the chat agent).
 * - A preview that doesn't build, or hits an error in the frame, says so in the bar; Keep and Discard stay.
 */
export function useReviewPreview(suiteId: SuiteId, buildId: string | null) {
  const [reviews, setReviews] = useState<PendingReview[] | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [held, setHeld] = useState<{ reviewId: string; build: string | null } | null>(null);
  const [busy, setBusy] = useState<'keep' | 'discard' | null>(null);
  const [problem, setProblem] = useState<PreviewProblem | null>(null);
  const asked = useRef(0);
  const buildRef = useRef(buildId);
  buildRef.current = buildId;

  const reload = useCallback(async (): Promise<PendingReview[] | null> => {
    const ask = ++asked.current;
    try {
      const next = await call('suites.reviews', { suiteId });
      if (ask === asked.current) setReviews(next);
      return next;
    } catch {
      return null;
    }
  }, [suiteId]);

  useEffect(() => {
    const stop = listen((event) => {
      if (event.name === 'history.changed' && event.payload.suiteId === suiteId) void reload();
    });
    void reload();
    return () => {
      asked.current += 1;
      stop();
    };
  }, [suiteId, reload]);

  const pending = useMemo(() => (reviews ?? []).filter((review) => review.state === 'pending'), [reviews]);
  const previewed = previewId ? (pending.find((review) => review.id === previewId) ?? null) : null;

  // Decided elsewhere: kept, it's held like our own Keep; discarded, the current dashboard comes back.
  useEffect(() => {
    if (!previewId || !reviews || previewed) return;
    if (reviews.find((review) => review.id === previewId)?.state === 'kept') setHeld({ reviewId: previewId, build: buildRef.current });
    setPreviewId(null);
    setProblem(null);
  }, [previewId, reviews, previewed]);

  // Held only while the dashboard still has the build it had at Keep, so the frame swaps straight to the new one.
  const holding = held && held.build === buildId ? held : null;
  useEffect(() => {
    if (!held) return;
    if (held.build !== buildId) {
      setHeld(null);
      return;
    }
    const timer = window.setTimeout(() => setHeld(null), HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [held, buildId]);

  /** Shows a waiting change's proposed version. False when it isn't waiting any more, or doesn't touch the dashboard. */
  const start = async (reviewId: string): Promise<boolean> => {
    const fresh = await reload();
    const review = fresh?.find((item) => item.id === reviewId);
    if (!fresh || !review || review.state !== 'pending' || !isDashboardReview(review)) return false;
    // With the list it was found in, so the preview never starts against an older one that lacks it.
    setReviews(fresh);
    setProblem(null);
    setPreviewId(reviewId);
    return true;
  };

  const decide = async (keep: boolean) => {
    if (!previewed) return;
    setBusy(keep ? 'keep' : 'discard');
    setProblem(null);
    const build = buildRef.current;
    try {
      const decided = await call('suites.review', { reviewId: previewed.id, keep });
      if (keep) setHeld({ reviewId: previewed.id, build });
      setPreviewId(null);
      setReviews((current) => current && current.map((review) => (review.id === decided.id ? decided : review)));
    } catch (cause) {
      setProblem({ message: errorMessage(cause), loaded: true });
    } finally {
      setBusy(null);
    }
  };

  return {
    pending,
    /** The change the bar is about, while it's previewed. */
    previewed,
    /** The change the frame runs: the previewed one, or the kept one until the new build arrives. */
    shown: previewId ?? holding?.reviewId ?? null,
    busy,
    problem,
    start,
    back: () => {
      setPreviewId(null);
      setProblem(null);
    },
    keep: () => decide(true),
    discard: () => decide(false),
    /** The frame says the preview didn't load or broke. */
    fail: (reviewId: string, next: PreviewProblem) => {
      if (reviewId === previewId) setProblem(next);
    },
  };
}

export type ReviewPreview = ReturnType<typeof useReviewPreview>;
