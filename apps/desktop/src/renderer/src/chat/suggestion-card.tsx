import { useAui } from '@assistant-ui/react';
import type { ChangedPath, FileDiff, PipelineId, Suggestion } from '@dashagent/types';
import { ChevronRight, FileMinus, FilePen, FilePlus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button, cn, formatAgo, formatCount, LoadingButton, Notice, Skeleton, Spinner } from '@dashagent/ui';
import { adjustText, useSuggestions } from '@/dashboards/suggestion-state';
import { call, errorMessage } from '@/lib/data';
import type { Mark } from '@/pipelines/describe';
import { FileDiffView } from '@/pipelines/review-card';
import { StatusMark } from '@/pipelines/status-mark';
import { useChatActions } from './chat-context';
import { fillComposer } from './composer-prefill';

/** Files listed before "Show all". */
const FILES_SHOWN = 4;

const marks: Record<Suggestion['state'], Mark> = {
  pending: { tone: 'waiting', label: 'Waiting for you' },
  accepted: { tone: 'running', done: true, label: 'Accepted' },
  discarded: { tone: 'idle', label: 'Discarded' },
  outdated: { tone: 'idle', label: 'Out of date' },
  failed: { tone: 'idle', label: 'Didn’t load' },
};

/** What a decided card says after its title. Only short words: the title keeps the room (the reason is its tooltip). */
const after: Partial<Record<Suggestion['state'], string>> = {
  accepted: 'Undo in History',
};

const changeIcons = { added: FilePlus, modified: FilePen, deleted: FileMinus };
const changeLabels = { added: 'Added', modified: 'Changed', deleted: 'Deleted' };

/**
 * The chat's record of a suggested dashboard update (M6b), by id, kept current by `suggestions.changed`. While it
 * waits: the state and time, the title, the why, the model that drafted it, the files (each opens its before and
 * after) and the bar's three buttons. Once decided it folds to one line ("Accepted · … · Undo in History").
 */
export function LiveSuggestionCard({ suggestionId, pipelineId, className }: { suggestionId: string; pipelineId: PipelineId; className?: string }) {
  const { list, error, put } = useSuggestions(pipelineId);
  const suggestion = list?.find((s) => s.id === suggestionId) ?? null;

  if (!suggestion) {
    return (
      <div className={cn('rounded-md border border-border bg-bg p-4', className)}>
        {list || error ? (
          <p className="text-caption text-fg-tertiary">{error ?? 'That suggested update is no longer listed.'}</p>
        ) : (
          <div aria-busy aria-label="Loading the suggested update" className="flex flex-col gap-2">
            <Skeleton className="h-3 w-40" />
            <Skeleton className="h-4 w-64 max-w-full" />
            <Skeleton className="mt-2 h-3 w-48" />
          </div>
        )}
      </div>
    );
  }
  if (suggestion.state !== 'pending') return <DecidedLine suggestion={suggestion} className={className} />;
  return <SuggestionCard suggestion={suggestion} onChange={put} className={className} />;
}

function SuggestionCard({ suggestion: s, onChange, className }: { suggestion: Suggestion; onChange: (next: Suggestion) => void; className?: string }) {
  const aui = useAui();
  const { chatId } = useChatActions();
  const [busy, setBusy] = useState<'accept' | 'discard' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const diffs = useSuggestionDiff(s.id, s.revision, open.size > 0);
  const folded = !all && s.files.length > FILES_SHOWN + 1;
  const files = folded ? s.files.slice(0, FILES_SHOWN) : s.files;

  const decide = async (action: 'accept' | 'discard') => {
    setBusy(action);
    setError(null);
    try {
      onChange(await call(action === 'accept' ? 'suggestions.accept' : 'suggestions.discard', { suggestionId: s.id }));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(null);
    }
  };

  const toggle = (path: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  return (
    <section aria-label="Suggested dashboard update" className={cn('min-w-0 rounded-md border border-border bg-bg p-4 select-text', className)}>
      <p className="flex min-w-0 items-center gap-1.5 text-caption text-fg-secondary tabular-nums">
        {s.revising ? <Spinner className="mr-0.5 text-fg-tertiary" /> : <StatusMark mark={marks.pending} className="mr-0.5" />}
        <span className="shrink-0 text-fg">{s.revising ? 'Adjusting' : marks.pending.label}</span>
        <span aria-hidden>·</span>
        <span className="min-w-0 truncate">
          {formatAgo(s.createdAt)}
          {s.revision > 1 && ` · revision ${formatCount(s.revision)}`}
        </span>
      </p>
      <h3 className="mt-1 line-clamp-3 text-body font-medium text-fg [overflow-wrap:anywhere]" title={s.title.length > 120 ? s.title : undefined}>
        {s.title}
      </h3>
      <p className="mt-0.5 line-clamp-4 text-caption text-fg-secondary [overflow-wrap:anywhere]" title={s.why.length > 240 ? s.why : undefined}>
        {s.why}
      </p>
      {s.route && (
        <p className="mt-1 truncate text-caption text-fg-tertiary" title={`${s.route.modelLabel} · ${s.route.reason}`}>
          Drafted with {s.route.modelLabel} · {s.route.reason}
        </p>
      )}

      {s.files.length > 0 && (
        <ul aria-label="Files" className="mt-3 flex flex-col border-t border-border pt-2">
          {files.map((file) => (
            <FileRow key={file.path} file={file} open={open.has(file.path)} onToggle={() => toggle(file.path)} diff={diffs} />
          ))}
        </ul>
      )}
      {folded && (
        <button type="button" onClick={() => setAll(true)} className="mt-1 text-caption text-fg underline underline-offset-2 tabular-nums">
          Show all {formatCount(s.files.length)} files
        </button>
      )}

      {error && (
        <Notice tone="failed" className="mt-3">
          {error}
        </Notice>
      )}
      <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
        <LoadingButton variant="ghost" loading={busy === 'discard'} disabled={busy === 'accept'} onClick={() => void decide('discard')}>
          Discard
        </LoadingButton>
        <Button disabled={busy !== null} onClick={() => fillComposer(aui, chatId, adjustText(s.title), { suggestionId: s.id })}>
          Adjust
        </Button>
        <LoadingButton variant="primary" loading={busy === 'accept'} disabled={busy === 'discard' || s.revising} onClick={() => void decide('accept')}>
          Accept
        </LoadingButton>
      </div>
    </section>
  );
}

/** A decided suggestion, folded to one line: its state, its title, and what's left to know. */
function DecidedLine({ suggestion: s, className }: { suggestion: Suggestion; className?: string }) {
  const mark = marks[s.state];
  const rest = after[s.state];
  return (
    <p
      className={cn('flex min-w-0 items-center gap-1.5 py-0.5 text-caption text-fg-secondary', className)}
      title={s.error ?? (s.title.length > 60 ? s.title : undefined)}
    >
      <StatusMark mark={mark} className="mr-0.5" />
      <span className="shrink-0 text-fg">{mark.label}</span>
      <span aria-hidden>·</span>
      <span className="min-w-0 truncate">{s.title}</span>
      {rest && (
        <>
          <span aria-hidden>·</span>
          <span className="shrink-0">{rest}</span>
        </>
      )}
    </p>
  );
}

function FileRow({ file, open, onToggle, diff }: { file: ChangedPath; open: boolean; onToggle: () => void; diff: ReturnType<typeof useSuggestionDiff> }) {
  const Icon = changeIcons[file.change];
  const cut = file.path.lastIndexOf('/') + 1;
  const found = diff.files?.find((d) => d.path === file.path);
  return (
    <li className="min-w-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="-mx-2 flex h-8 w-[calc(100%+16px)] min-w-0 items-center gap-2 rounded-sm px-2 text-left transition-colors duration-120 ease-out hover:bg-bg-muted"
      >
        <ChevronRight
          className={cn('size-3.5 shrink-0 text-fg-tertiary transition-transform duration-180 ease-out motion-reduce:transition-none', open && 'rotate-90')}
          strokeWidth={1.75}
          aria-hidden
        />
        <Icon className="size-3.5 shrink-0 text-fg-tertiary" strokeWidth={1.75} aria-hidden />
        <span className="min-w-0 flex-1 truncate font-mono text-caption" title={file.path}>
          <span className="text-fg-tertiary">{file.path.slice(0, cut)}</span>
          <span className="text-fg">{file.path.slice(cut)}</span>
        </span>
        <span className="shrink-0 text-caption text-fg-tertiary">{changeLabels[file.change]}</span>
      </button>
      {open && (
        <div className="appear mt-1 mb-2">
          {found ? (
            <FileDiffView diff={found} />
          ) : diff.error ? (
            <Notice tone="failed">Couldn’t load the changes: {diff.error}</Notice>
          ) : diff.files ? (
            <p className="text-caption text-fg-tertiary">No before and after for this file.</p>
          ) : (
            <p className="flex items-center gap-2 text-caption text-fg-tertiary">
              <Spinner />
              Loading the changes
            </p>
          )}
        </div>
      )}
    </li>
  );
}

/** The draft's files before and after, fetched once something opens, and again for a new revision. */
function useSuggestionDiff(suggestionId: string, revision: number, wanted: boolean) {
  const [state, setState] = useState<{ revision: number; files: FileDiff[] | null; error: string | null }>({ revision, files: null, error: null });
  const current = state.revision === revision ? state : { revision, files: null, error: null };
  useEffect(() => {
    if (!wanted || current.files || current.error) return;
    let live = true;
    call('suggestions.diff', { suggestionId }).then(
      (files) => live && setState({ revision, files, error: null }),
      (cause: unknown) => live && setState({ revision, files: null, error: errorMessage(cause) }),
    );
    return () => {
      live = false;
    };
  }, [suggestionId, revision, wanted, current.files, current.error]);
  return current;
}
