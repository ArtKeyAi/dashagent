import type { ImportId, ImportInfo } from '@dashagent/types';
import { createContext, useCallback, useContext, useMemo, useState } from 'react';

/**
 * The way into the import screens from anywhere on the Pipelines page: the source picker, an import's progress (an
 * update started from a pipeline's settings, a row on the list), and a ready import's review. The page owns the dialog
 * and the review, so a pipeline's panel can start an update without knowing where they live.
 */
export interface ImportFlow {
  /** Opens the source picker. `instant` when opened from the keyboard. */
  open: (instant: boolean) => void;
  /** Shows an import's progress in the dialog. */
  follow: (info: ImportInfo, instant?: boolean) => void;
  /** Opens a ready import's review page. */
  review: (importId: ImportId) => void;
}

const Flow = createContext<ImportFlow | null>(null);
export const ImportFlowProvider = Flow.Provider;

export function useImportFlow(): ImportFlow {
  const flow = useContext(Flow);
  if (!flow) throw new Error('useImportFlow needs an ImportFlowProvider (the Pipelines page).');
  return flow;
}

export interface DialogState {
  open: boolean;
  instant: boolean;
  /** The import to show; null opens the picker. */
  following: ImportInfo | null;
}

/** The Pipelines page's import state: the dialog, and the import whose review is open. */
export function useImportFlowState() {
  const [dialog, setDialog] = useState<DialogState>({ open: false, instant: false, following: null });
  const [reviewing, setReviewing] = useState<ImportId | null>(null);

  const flow = useMemo<ImportFlow>(
    () => ({
      open: (instant) => setDialog({ open: true, instant, following: null }),
      follow: (info, instant = false) => setDialog({ open: true, instant, following: info }),
      review: (importId) => {
        setDialog((current) => ({ ...current, open: false }));
        setReviewing(importId);
      },
    }),
    [],
  );

  /** Escape sets `instant` before Radix closes the dialog, so a close without it keeps the flag. */
  const setDialogOpen = useCallback(
    (open: boolean, instant?: boolean) => setDialog((current) => ({ ...current, open, instant: instant ?? current.instant })),
    [],
  );
  const closeReview = useCallback(() => setReviewing(null), []);

  return { flow, dialog, setDialogOpen, reviewing, closeReview };
}
