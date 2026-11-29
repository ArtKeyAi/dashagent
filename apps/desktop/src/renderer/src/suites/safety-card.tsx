import type { SuiteId, SafetyChange, SafetyState } from '@dashagent/types';
import { FolderOpen } from 'lucide-react';
import { useCallback, useEffect, useId, useState } from 'react';
import { Button, cn, formatCount, LoadingButton, Notice, StatusDot } from '@dashagent/ui';
import { call, errorMessage, listen } from '@/lib/data';

/** Changes listed before "Show all". */
const CHANGES_SHOWN = 4;

/**
 * The suite's safety settings against the pinned ones (M5b D10): gates, reservations and the domains key headers may
 * go to. Read again whenever the suites change, since an edit job, the chat, a dashboard or the user's editor may
 * have changed `suite.yaml`.
 */
export function useSafety(suiteId: SuiteId) {
  const [state, setState] = useState<SafetyState | null>(null);
  const load = useCallback(
    () =>
      call('suites.safety', { suiteId }).then(
        (next) => setState(next),
        // Without the answer the card can't say anything true; the orchestrator still holds the gated items.
        () => {},
      ),
    [suiteId],
  );
  useEffect(() => {
    setState(null);
    void load();
    return listen((event) => {
      // A pinned file changed on disk (a dashboard, an agent or your editor) shows the card at once, not on the next visit.
      if (event.name === 'suites.changed' || (event.name === 'files.changed' && event.payload.suiteId === suiteId)) void load();
    });
  }, [load]);
  return { state, changes: state?.changes ?? [], setState };
}

/**
 * "Safety settings changed": each change, before and after, and the user's click that keeps them. Host only: never a
 * chat tool or a dashboard call. Keeping them isn't the primary action, because a change the user didn't make is
 * exactly what this card exists to catch; leaving it unconfirmed is safe, since the affected gated items just wait.
 */
export function SafetyCard({
  suiteId,
  changes,
  folder,
  onState,
  className,
}: {
  suiteId: SuiteId;
  changes: SafetyChange[];
  folder: string;
  /** The settings after Keep (no changes left), or read again after a refusal (the list may have changed). */
  onState: (state: SafetyState) => void;
  className?: string;
}) {
  const titleId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const folded = !all && changes.length > CHANGES_SHOWN + 1;
  const shown = folded ? changes.slice(0, CHANGES_SHOWN) : changes;

  const keep = async () => {
    setBusy(true);
    setError(null);
    try {
      onState(await call('suites.confirmSafety', { suiteId }));
    } catch (cause) {
      setError(errorMessage(cause));
      // Refused because the settings changed again, for example: show the list as it is now.
      void call('suites.safety', { suiteId }).then(onState, () => {});
    } finally {
      setBusy(false);
    }
  };

  return (
    <section role="group" aria-labelledby={titleId} className={cn('appear min-w-0 rounded-md border border-border bg-bg p-4 select-text', className)}>
      <h3 id={titleId} className="flex items-center gap-2 text-body font-medium text-fg">
        <StatusDot tone="waiting" />
        Safety settings changed
      </h3>
      <p className="mt-1 text-body text-fg-secondary">Gated agents, actions and new key domains wait until you confirm.</p>

      <ul aria-label="Changes" className="mt-3 flex flex-col gap-2.5 border-t border-border pt-3">
        {shown.map((change, index) => (
          <li key={`${change.what}-${index}`} className="min-w-0">
            <p className="text-body text-fg [overflow-wrap:anywhere]">{change.what}</p>
            <dl className="mt-0.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 text-caption [overflow-wrap:anywhere]">
              <dt className="text-fg-tertiary">Before</dt>
              <dd className="line-clamp-3 min-w-0 text-fg-secondary">{change.before ?? 'None'}</dd>
              <dt className="text-fg-tertiary">After</dt>
              <dd className="line-clamp-3 min-w-0 text-fg">{change.after ?? 'None'}</dd>
            </dl>
          </li>
        ))}
      </ul>
      {folded && (
        <button type="button" onClick={() => setAll(true)} className="mt-2.5 text-caption text-fg underline underline-offset-2 tabular-nums">
          Show all {formatCount(changes.length)}
        </button>
      )}

      <p className="mt-3 text-caption text-fg-tertiary">Didn’t expect these? Leave them unconfirmed and check suite.yaml in the folder.</p>
      {error && (
        <Notice tone="failed" className="mt-3">
          {error}
        </Notice>
      )}
      <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
        <Button variant="ghost" onClick={() => void call('files.open', { path: folder }).catch(() => {})}>
          <FolderOpen strokeWidth={1.75} aria-hidden />
          Open folder
        </Button>
        <LoadingButton loading={busy} onClick={() => void keep()}>
          Keep these changes
        </LoadingButton>
      </div>
    </section>
  );
}
