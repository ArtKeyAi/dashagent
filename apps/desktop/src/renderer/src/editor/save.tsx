import type { EditOp, PipelineChange, PipelineId, PipelineProblem, SafetyChange } from '@dashagent/types';
import { CalendarClock, ShieldAlert } from 'lucide-react';
import { useCallback, useRef, useState } from 'react';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Button,
  formatCount,
  LoadingButton,
} from '@dashagent/ui';
import { call, errorMessage } from '@/lib/data';

/**
 * The one way the app saves an edit (M6): `pipelines.edit`, and when the service answers `needsConfirm`, the save
 * confirm, then the same ops again with `confirmSafety`. Every editor section and the run card's "Save as workflow"
 * use it. No CodeMirror and no `motion` here: the run card sits in the main chunk.
 */

export type SaveResult =
  | { status: 'applied'; change: PipelineChange }
  | { status: 'refused'; problems: PipelineProblem[] }
  | { status: 'cancelled' }
  | { status: 'failed'; error: string };

interface Pending {
  safety: SafetyChange[];
  schedules: string[];
  decide: (confirmed: boolean) => void;
}

export function useEdit(pipelineId: PipelineId, onApplied?: (change: PipelineChange) => void) {
  const [saving, setSaving] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [confirming, setConfirming] = useState(false);
  const applied = useRef(onApplied);
  applied.current = onApplied;

  const save = useCallback(
    async (ops: EditOp[], summary?: string): Promise<SaveResult> => {
      setSaving(true);
      try {
        const params = { pipelineId, ops, ...(summary ? { summary } : {}) };
        let result = await call('pipelines.edit', params);
        if (result.status === 'needsConfirm') {
          const { safety, schedules } = result;
          const confirmed = await new Promise<boolean>((decide) => setPending({ safety, schedules, decide }));
          if (!confirmed) return { status: 'cancelled' };
          result = await call('pipelines.edit', { ...params, confirmSafety: true });
        }
        switch (result.status) {
          case 'applied':
            applied.current?.(result.change);
            return result;
          case 'refused':
            return result;
          case 'needsConfirm':
            return { status: 'failed', error: 'The safety settings changed again while you confirmed. Save once more to see them.' };
          case 'review':
            return { status: 'failed', error: 'The edit went to review instead of being saved. Keep it from Changes.' };
        }
      } catch (cause) {
        return { status: 'failed', error: errorMessage(cause) };
      } finally {
        setSaving(false);
        setPending(null);
        setConfirming(false);
      }
    },
    [pipelineId],
  );

  const dialog = (
    <SaveConfirm
      pending={pending}
      confirming={confirming}
      onConfirm={() => {
        setConfirming(true);
        pending?.decide(true);
      }}
      onCancel={() => pending?.decide(false)}
    />
  );

  return { save, saving, dialog };
}

const SHOWN = 4;

/**
 * "This save changes safety settings": each change before and after, and the pre-approved schedules whose Skip
 * approval pauses. Confirming is the app's own click (M5b's D10), so it's a separate, named step: focus starts on
 * Keep editing, and the primary says what it does. The list may include an earlier change still waiting for a
 * confirm, so it doesn't say "your edit".
 */
function SaveConfirm({
  pending,
  confirming,
  onConfirm,
  onCancel,
}: {
  pending: Pending | null;
  confirming: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const [all, setAll] = useState(false);
  const safety = pending?.safety ?? [];
  const schedules = pending?.schedules ?? [];
  const folded = !all && safety.length > SHOWN + 1;
  const shown = folded ? safety.slice(0, SHOWN) : safety;

  return (
    <AlertDialog
      open={pending !== null}
      onOpenChange={(open) => {
        if (!open && !confirming) onCancel();
        if (!open) setAll(false);
      }}
    >
      <AlertDialogContent className="max-w-[480px] p-0">
        <div className="min-h-0 overflow-y-auto p-6">
          <AlertDialogTitle>{safety.length > 0 ? 'This save changes safety settings' : 'This save pauses a pre-approved schedule'}</AlertDialogTitle>
          <AlertDialogDescription>
            {safety.length > 0
              ? 'Saving here also confirms them, including any earlier change that was still waiting for you. Runs then ask before these steps as set below.'
              : 'The workflow it runs is changing, so it will ask before its gated steps again until you turn Skip approval back on.'}
          </AlertDialogDescription>

          {safety.length > 0 && (
            <ul aria-label="Safety changes" className="mt-4 flex flex-col gap-3 border-t border-border pt-3 select-text">
              {shown.map((change, index) => (
                <li key={`${change.what}-${index}`} className="flex min-w-0 gap-2">
                  <ShieldAlert className="mt-0.5 size-4 shrink-0 text-fg-tertiary" strokeWidth={1.75} aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="text-body text-fg [overflow-wrap:anywhere]">{change.what}</p>
                    <dl className="mt-0.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 text-caption [overflow-wrap:anywhere]">
                      <dt className="text-fg-tertiary">Before</dt>
                      <dd className="line-clamp-3 min-w-0 text-fg-secondary">{change.before ?? 'None'}</dd>
                      <dt className="text-fg-tertiary">After</dt>
                      <dd className="line-clamp-3 min-w-0 text-fg">{change.after ?? 'None'}</dd>
                    </dl>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {folded && (
            <button type="button" onClick={() => setAll(true)} className="mt-2 ml-6 text-caption text-fg underline underline-offset-2 tabular-nums">
              Show all {formatCount(safety.length)}
            </button>
          )}

          {schedules.length > 0 && (
            <div className="mt-4 flex min-w-0 gap-2 border-t border-border pt-3">
              <CalendarClock className="mt-0.5 size-4 shrink-0 text-fg-tertiary" strokeWidth={1.75} aria-hidden />
              <div className="min-w-0">
                <p className="text-body text-fg">
                  {schedules.length === 1 ? 'Skip approval pauses on this schedule' : `Skip approval pauses on ${formatCount(schedules.length)} schedules`}
                </p>
                <ul className="mt-0.5 text-caption text-fg-secondary">
                  {schedules.slice(0, 8).map((title, index) => (
                    <li key={`${title}-${index}`} className="truncate" title={title}>
                      {title}
                    </li>
                  ))}
                  {schedules.length > 8 && <li className="text-fg-tertiary tabular-nums">and {formatCount(schedules.length - 8)} more</li>}
                </ul>
                <p className="mt-1 text-caption text-fg-tertiary">Turn it on again from the schedule once you’ve checked the change.</p>
              </div>
            </div>
          )}
        </div>
        <div className="flex shrink-0 justify-end gap-2 border-t border-border px-6 py-4">
          <AlertDialogCancel asChild>
            <Button disabled={confirming}>Keep editing</Button>
          </AlertDialogCancel>
          <LoadingButton variant="primary" loading={confirming} onClick={onConfirm}>
            Save and confirm
          </LoadingButton>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
