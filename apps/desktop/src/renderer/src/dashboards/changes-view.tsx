import type { ChangedPath, PipelineChange, PipelineId } from '@dashagent/types';
import { ChevronRight, FileMinus, FilePen, FilePlus, History, Undo2 } from 'lucide-react';
import { useEffect, useState } from 'react';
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
  cn,
  EmptyState,
  formatAgo,
  LoadingButton,
  Notice,
  Skeleton,
  useInstant,
} from '@dashagent/ui';
import { call, errorMessage } from '@/lib/data';
import { agentNames, usageParts } from '@/pipelines/describe';
import { tierLabel } from '@/imports/describe';
import { changeKindLabel, undoQuestion } from './describe';

/**
 * History: every edit the app made to this pipeline (Create, dashboard changes, parameter saves), newest first. The
 * latest one not yet undone has Undo, behind a confirm. Reloads when the dashboard's build or job moves on.
 */
export function ChangesView({ pipelineId, version, now }: { pipelineId: PipelineId; version: string; now: number }) {
  const [changes, setChanges] = useState<PipelineChange[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setError(null);
    call('pipelines.changes', { pipelineId }).then(
      (next) => live && setChanges(next),
      (cause: unknown) => live && setError(errorMessage(cause)),
    );
    return () => {
      live = false;
    };
  }, [pipelineId, version, attempt]);

  if (!changes) {
    return error ? (
      <div className="px-4 pt-4">
        <Notice tone="failed" action={<Button size="sm" onClick={() => setAttempt((n) => n + 1)}>Try again</Button>}>
          Couldn’t load the history: {error}
        </Notice>
      </div>
    ) : (
      <div aria-busy aria-label="Loading the history" className="flex flex-col gap-5 px-4 pt-4">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex flex-col gap-1.5">
            <Skeleton className="h-3 w-32" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        ))}
      </div>
    );
  }

  if (changes.length === 0) {
    return (
      <EmptyState icon={History} title="No changes yet">
        Changes you ask for in the Edit box or the chat show here, each with the files it touched. The latest can be undone.
      </EmptyState>
    );
  }

  return (
    <ol aria-label="Changes" className="flex flex-col px-4 pb-8">
      {changes.map((change) => (
        <ChangeRow
          key={change.id}
          pipelineId={pipelineId}
          change={change}
          now={now}
          onUndone={(undone) => setChanges((current) => current?.map((c) => (c.id === undone.id ? undone : { ...c, canUndo: false })) ?? null)}
        />
      ))}
    </ol>
  );
}

function ChangeRow({
  pipelineId,
  change,
  now,
  onUndone,
}: {
  pipelineId: PipelineId;
  change: PipelineChange;
  now: number;
  onUndone: (change: PipelineChange) => void;
}) {
  const [filesOpen, setFilesOpen] = useState(false);
  const facts = [
    change.agentId ? agentNames[change.agentId] : null,
    change.tier ? tierLabel(change.tier) : null,
    ...usageParts(change.usage),
  ].filter((fact): fact is string => Boolean(fact));

  return (
    <li className="min-w-0 border-b border-border py-4 last:border-b-0">
      <div className="flex min-w-0 items-center gap-2">
        <span className="text-label text-fg">{changeKindLabel(change.kind)}</span>
        <time className="text-caption text-fg-tertiary" dateTime={new Date(change.at).toISOString()} title={new Date(change.at).toLocaleString()}>
          {formatAgo(change.at, now)}
        </time>
        {change.undone && <Badge>Undone</Badge>}
        {change.canUndo && (
          <span className="ml-auto">
            <UndoChange pipelineId={pipelineId} change={change} onUndone={onUndone} />
          </span>
        )}
      </div>
      <p dir="auto" className={cn('mt-1 line-clamp-4 text-body [overflow-wrap:anywhere]', change.undone ? 'text-fg-tertiary' : 'text-fg')} title={change.summary}>
        {change.summary}
      </p>
      {change.request && (
        <p dir="auto" className="mt-1 line-clamp-2 text-caption text-fg-secondary [overflow-wrap:anywhere]" title={change.request}>
          You asked: {change.request}
        </p>
      )}
      {change.files.length > 0 && (
        <div className="mt-2">
          <button
            type="button"
            aria-expanded={filesOpen}
            onClick={() => setFilesOpen((open) => !open)}
            className="-ml-1 flex items-center gap-1 rounded-xs px-1 text-caption text-fg-secondary transition-colors duration-120 ease-out hover:text-fg"
          >
            <ChevronRight className={cn('size-3.5 transition-transform duration-180 ease-out', filesOpen && 'rotate-90')} strokeWidth={1.75} aria-hidden />
            {change.files.length === 1 ? '1 file' : `${change.files.length} files`}
          </button>
          {filesOpen && <FileList files={change.files} />}
        </div>
      )}
      {facts.length > 0 && <p className="mt-2 text-caption text-fg-tertiary tabular-nums">{facts.join(' · ')}</p>}
    </li>
  );
}

const fileIcons = { added: FilePlus, modified: FilePen, deleted: FileMinus } as const;
const fileWords = { added: 'added', modified: 'changed', deleted: 'deleted' } as const;

function FileList({ files }: { files: ChangedPath[] }) {
  return (
    <ul aria-label="Files" className="appear mt-1.5 flex flex-col gap-1 pl-5 select-text">
      {files.map((file) => {
        const Icon = fileIcons[file.change];
        return (
          <li key={file.path} className="flex min-w-0 items-start gap-1.5">
            <Icon className="mt-0.5 size-3.5 shrink-0 text-fg-tertiary" strokeWidth={1.75} aria-hidden />
            <span className="min-w-0 font-mono text-caption text-fg-secondary [overflow-wrap:anywhere]">{file.path}</span>
            <span className="sr-only">({fileWords[file.change]})</span>
          </li>
        );
      })}
    </ul>
  );
}

function UndoChange({
  pipelineId,
  change,
  onUndone,
}: {
  pipelineId: PipelineId;
  change: PipelineChange;
  onUndone: (change: PipelineChange) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const instant = useInstant();
  const question = undoQuestion(change);

  const undo = async () => {
    setBusy(true);
    setError(null);
    try {
      onUndone(await call('pipelines.undoChange', { pipelineId }));
      setOpen(false);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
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
        <Button size="sm" {...instant.trigger}>
          <Undo2 strokeWidth={1.75} aria-hidden />
          Undo
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent instant={instant.instant} onEscapeKeyDown={() => instant.setInstant(true)}>
        <AlertDialogTitle>{question.title}</AlertDialogTitle>
        <AlertDialogDescription>{question.body}</AlertDialogDescription>
        <p dir="auto" className="mt-3 line-clamp-3 text-caption text-fg-secondary [overflow-wrap:anywhere]">
          {change.summary}
        </p>
        {error && (
          <Notice tone="failed" className="mt-3">
            {error}
          </Notice>
        )}
        <div className="mt-6 flex justify-end gap-2">
          <AlertDialogCancel asChild>
            <Button>Keep it</Button>
          </AlertDialogCancel>
          <AlertDialogAction asChild>
            <LoadingButton
              variant="primary"
              loading={busy}
              onClick={(event) => {
                event.preventDefault();
                void undo();
              }}
            >
              <Undo2 strokeWidth={1.75} aria-hidden />
              Undo change
            </LoadingButton>
          </AlertDialogAction>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
