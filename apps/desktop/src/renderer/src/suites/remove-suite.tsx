import type { SuiteDetail } from '@dashagent/types';
import { Trash2 } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Button,
  LoadingButton,
  Notice,
} from '@dashagent/ui';
import { call, errorMessage } from '@/lib/data';
import { useSchedules } from '@/schedules/use-schedules';

/**
 * What goes with a removed suite, in the chat's words too (`suites.remove`'s card): its schedules (counted; null when
 * they couldn't be read), its run history and the shortcuts Dashagent made for it. Its folder stays.
 */
function removedText(schedules: number | null): string {
  const rest = 'Its folder and every file in it stay on disk, so you can add it again later.';
  if (schedules === null) return `Its schedules, run history and any shortcuts you made for it are removed too. ${rest}`;
  if (schedules === 0) return `Its run history and any shortcuts you made for it are removed too. ${rest}`;
  const these = schedules === 1 ? 'Its schedule is' : `Its ${schedules} schedules are`;
  return `${these} removed too, with its run history and any shortcuts you made for it. ${rest}`;
}

/**
 * "Remove *suite*?", the confirm behind Remove from Dashagent: in the suite's settings, under Folder, and in the AI
 * Suites list's row menu. It opens once the suite's schedules are read, so their count never changes the text under you.
 */
export function RemoveSuiteDialog({
  suite,
  open,
  instant,
  onOpenChange,
  onEscape,
  onRemoved,
  children,
}: {
  suite: Pick<SuiteDetail, 'id' | 'name'>;
  open: boolean;
  instant: boolean;
  onOpenChange: (open: boolean) => void;
  onEscape?: () => void;
  onRemoved: () => void;
  /** Its trigger, when it has one. */
  children?: ReactNode;
}) {
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const schedules = useSchedules(suite.id);
  const count = schedules.schedules?.length ?? null;
  const known = schedules.schedules !== null || schedules.error !== null;

  useEffect(() => {
    if (open) setError(null);
  }, [open]);

  const remove = async () => {
    setRemoving(true);
    setError(null);
    try {
      await call('suites.remove', { suiteId: suite.id });
      onOpenChange(false);
      onRemoved();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setRemoving(false);
    }
  };

  return (
    <AlertDialog open={open && known} onOpenChange={onOpenChange}>
      {children}
      <AlertDialogContent instant={instant} onEscapeKeyDown={onEscape}>
        <AlertDialogTitle>Remove {suite.name}?</AlertDialogTitle>
        <AlertDialogDescription>{removedText(count)}</AlertDialogDescription>
        {error && (
          <Notice tone="failed" className="mt-3">
            Couldn't remove it: {error}
          </Notice>
        )}
        <div className="mt-6 flex justify-end gap-2">
          <AlertDialogCancel asChild>
            <Button>Cancel</Button>
          </AlertDialogCancel>
          <AlertDialogAction asChild>
            <LoadingButton
              loading={removing}
              className="text-status-failed"
              onClick={(event) => {
                event.preventDefault();
                void remove();
              }}
            >
              <Trash2 strokeWidth={1.75} aria-hidden />
              Remove suite
            </LoadingButton>
          </AlertDialogAction>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
