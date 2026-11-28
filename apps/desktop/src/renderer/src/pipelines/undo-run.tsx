import { ALLOWED_ACTION_PREFIX } from '@dashagent/types';
import type { PipelineId, RunInfo } from '@dashagent/types';
import { Undo2 } from 'lucide-react';
import { useState } from 'react';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle, AlertDialogTrigger, Button, LoadingButton, Notice, useInstant } from '@dashagent/ui';
import { call, errorMessage } from '@/lib/data';

/** Undoes the pipeline's last run after a confirm that says what it reverts and what it can't. */
export function UndoRun({ pipelineId, run, onUndone }: { pipelineId: PipelineId; run: RunInfo; onUndone: (run: RunInfo) => void }) {
  const [open, setOpen] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const instant = useInstant();

  const undo = async () => {
    setUndoing(true);
    setError(null);
    try {
      onUndone(await call('runs.undo', { pipelineId }));
      setOpen(false);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setUndoing(false);
    }
  };

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setError(null);
      }}
    >
      <AlertDialogTrigger asChild>
        <Button size="sm" className="text-status-failed" {...instant.trigger}>
          <Undo2 strokeWidth={1.75} aria-hidden />
          Undo run {run.number}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent instant={instant.instant} onEscapeKeyDown={() => instant.setInstant(true)}>
        <AlertDialogTitle>{run.overlapped ? `Undo run ${run.number}'s records?` : `Undo run ${run.number}?`}</AlertDialogTitle>
        <AlertDialogDescription>
          {run.overlapped
            ? `Run ${run.number} ran at the same time as another run, so its file changes can't be told apart and stay as they are. This undoes only the records it wrote.`
            : `This puts back the files run ${run.number} changed in the pipeline's folder, as they were before it ran, and the records it wrote.`}{' '}
          {gatedActions(run).length > 0
            ? `It already ran ${gatedActions(run).map((action) => action.label ?? action.target.replace(/^\w+:/, '')).join(', ')}; undo can't take that back.`
            : "Anything the run sent or published, such as emails or posts, can't be undone."}{' '}
          The run stays in history, marked undone.
        </AlertDialogDescription>
        {error && (
          <Notice tone="failed" className="mt-3">
            Couldn't undo it: {error}
          </Notice>
        )}
        <div className="mt-6 flex justify-end gap-2">
          <AlertDialogCancel asChild>
            <Button>Cancel</Button>
          </AlertDialogCancel>
          <AlertDialogAction asChild>
            <LoadingButton
              loading={undoing}
              className="text-status-failed"
              onClick={(event) => {
                event.preventDefault();
                void undo();
              }}
            >
              <Undo2 strokeWidth={1.75} aria-hidden />
              Undo run
            </LoadingButton>
          </AlertDialogAction>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** The gated actions a run already did (a publish, a send). Cards "Approve everything" answered aren't listed: undo reverts their file changes. */
function gatedActions(run: RunInfo) {
  return (run.actions ?? []).filter((action) => !action.gateId.startsWith(ALLOWED_ACTION_PREFIX));
}
