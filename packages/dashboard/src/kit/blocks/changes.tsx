import type { ChangeKind, PipelineChange } from '@dashagent/types';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  AlertDialogTrigger,
  Badge,
  Button,
  EmptyState,
  formatAgo,
  LoadingButton,
  Notice,
  plural,
  Skeleton,
  useInstant,
} from '@dashagent/ui';
import { useState } from 'react';
import { undoChange } from '../../react/actions';
import { useChanges } from '../../react/hooks';
import { agentNames } from '../format';
import { PenIcon, UndoIcon } from '../icons';
import { errorMessage } from './util';

export const changeKinds: Record<ChangeKind, string> = {
  create: 'Create pipeline',
  dashboard: 'Dashboard change',
  parameters: 'Parameters',
  rule: 'New rule',
  consolidate: 'Rules tidied',
  rules: 'Rules edited',
  edit: 'Pipeline edit',
  chat: 'Chat edit',
  dashboardFiles: 'Dashboard edits',
  suggestion: 'Suggested update',
  retire: 'Old dashboard removed',
  context: 'Context',
};

/**
 * The app's edits to this pipeline, newest first: Create, dashboard changes and parameter saves, each with what it
 * changed. Undo reverts the latest one that isn't undone yet.
 */
export function ChangeHistory() {
  const changes = useChanges();

  if (!changes.data) {
    if (changes.error) {
      return (
        <Notice tone="failed" action={<Button size="sm" onClick={changes.refresh}>Try again</Button>}>
          Couldn't load the changes: {changes.error}
        </Notice>
      );
    }
    return (
      <div aria-hidden className="flex flex-col gap-3">
        <Skeleton className="h-4 w-64" />
        <Skeleton className="h-4 w-52" />
      </div>
    );
  }
  if (changes.data.length === 0) {
    return (
      <EmptyState icon={PenIcon} title="No changes yet">
        Changes you ask for in the Edit box or the chat, and parameter saves, show here. Each one can be undone.
      </EmptyState>
    );
  }

  return (
    <ol aria-label="Changes" className="flex flex-col divide-y divide-border">
      {changes.data.map((change) => (
        <li key={change.id} className="flex min-w-0 items-start gap-3 py-3 first:pt-0">
          <div className="min-w-0 flex-1">
            <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-body font-medium text-fg">{changeKinds[change.kind]}</span>
              {change.undone && <Badge>Undone</Badge>}
            </p>
            <p className="mt-0.5 text-body text-fg-secondary [overflow-wrap:anywhere] select-text">{change.summary}</p>
            {change.request && (
              <p className="mt-0.5 line-clamp-2 text-caption text-fg-tertiary [overflow-wrap:anywhere]" title={change.request}>
                You asked: “{change.request}”
              </p>
            )}
            <p className="mt-1 text-caption text-fg-tertiary tabular-nums">
              {plural(change.files.length, 'file', 'files')} · {formatAgo(change.at)}
              {change.agentId && ` · ${agentNames[change.agentId]}`}
            </p>
          </div>
          {change.canUndo && <UndoChangeButton change={change} />}
        </li>
      ))}
    </ol>
  );
}

/** Undo for the latest change, after a confirm that names it. */
export function UndoChangeButton({ change }: { change: PipelineChange }) {
  const [open, setOpen] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const instant = useInstant();

  const undo = async () => {
    setUndoing(true);
    setError(null);
    try {
      await undoChange();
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
        <Button size="sm" className="shrink-0 text-status-failed" {...instant.trigger}>
          <UndoIcon aria-hidden />
          Undo
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent instant={instant.instant} onEscapeKeyDown={() => instant.setInstant(true)}>
        <AlertDialogTitle>Undo this change?</AlertDialogTitle>
        <AlertDialogDescription>
          {change.kind === 'rule' ? (
            <>
              {change.summary} The rule comes out of rules.md, and any rule it merged away comes back. The other rules stay as they are.
            </>
          ) : (
            <>
              {change.summary.startsWith(changeKinds[change.kind]) ? change.summary : `${changeKinds[change.kind]}: ${change.summary}`} The{' '}
              {plural(change.files.length, 'file', 'files')} it changed go back to how they were. If you changed them since, the undo is
              refused and nothing changes.
            </>
          )}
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
              <UndoIcon aria-hidden />
              Undo change
            </LoadingButton>
          </AlertDialogAction>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
