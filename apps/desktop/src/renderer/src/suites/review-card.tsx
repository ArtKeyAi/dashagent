import { isDashboardReview, type ChangedPath, type FileDiff, type PendingReview, type SuiteId, type SuiteSummary } from '@halfdesk/types';
import { ChevronRight, Eye, FileMinus, FilePen, FilePlus, ShieldAlert } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Button, cn, formatAgo, formatCount, LoadingButton, Notice, Skeleton, Spinner, Tooltip, TooltipContent, TooltipTrigger } from '@halfdesk/ui';
import { call, errorMessage, listen } from '@/lib/data';
import { showReview } from '@/lib/navigate';
import type { Mark } from './describe';
import { diffCounts, foldUnchanged, lineDiff, type DiffRow } from './line-diff';
import { StatusMark } from './status-mark';

/** Files listed before "Show all". */
const FILES_SHOWN = 6;
/** Diff rows drawn before "Show all", so a whole rewrite doesn't mount thousands of rows. */
const ROWS_SHOWN = 80;

const sources: Record<PendingReview['source'], string> = {
  edit: 'An edit from the chat',
  job: 'A change from the chat',
  sweep: 'Files the chat agent wrote',
};

const marks: Record<PendingReview['state'], Mark> = {
  pending: { tone: 'waiting', label: 'Waiting for you' },
  kept: { tone: 'running', done: true, label: 'Kept' },
  discarded: { tone: 'idle', label: 'Discarded' },
};

const changeIcons = { added: FilePlus, modified: FilePen, deleted: FileMinus };
const changeLabels = { added: 'Added', modified: 'Changed', deleted: 'Deleted' };

/**
 * A chat edit waiting for Keep or Discard (M6): what it does, the files it touches, each file's before and after
 * (fetched on the first open), and Keep (primary) or Discard. Nothing reaches a run before Keep. Gate-related changes
 * say they still wait for "Safety settings changed" in the app. Once decided, it says so and its buttons go.
 * A change to the dashboard has Preview: the suite's dashboard runs the proposed version first (`showReview`).
 * Exported for the editor page's Changes view; `onReview` gets the decided review.
 */
export function ReviewCard({
  review,
  variant = 'panel',
  preview = true,
  onReview,
  className,
}: {
  review: PendingReview;
  /** `chat` frames it as a card in the transcript. */
  variant?: 'chat' | 'panel';
  /** False where the dashboard can't show it (the editor). */
  preview?: boolean;
  onReview?: (review: PendingReview) => void;
  className?: string;
}) {
  const [busy, setBusy] = useState<'keep' | 'discard' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const diffs = useReviewDiff(review.id, open.size > 0);
  const pending = review.state === 'pending';
  const mark = marks[review.state];
  const folded = !all && review.files.length > FILES_SHOWN + 1;
  const files = folded ? review.files.slice(0, FILES_SHOWN) : review.files;

  const decide = async (keep: boolean) => {
    setBusy(keep ? 'keep' : 'discard');
    setError(null);
    try {
      onReview?.(await call('suites.review', { reviewId: review.id, keep }));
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
    <section
      aria-label="Chat edit to review"
      // The dashboard page finds it here to scroll to and mark (the waiting list's row); `data-marked` until a click.
      data-review-id={review.id}
      tabIndex={-1}
      className={cn(
        'min-w-0 outline-none outline-offset-2 select-text data-marked:outline-2 data-marked:outline-solid data-marked:outline-focus',
        variant === 'chat' ? 'rounded-md border border-border bg-bg p-4' : 'rounded-xs',
        className,
      )}
    >
      <p className="flex items-center gap-1.5 text-caption text-fg-secondary tabular-nums">
        <StatusMark mark={mark} className="mr-0.5" />
        <span className="text-fg">{mark.label}</span>
        <span aria-hidden>·</span>
        <span className="min-w-0 truncate">{formatAgo(review.at)}</span>
      </p>
      <h3 className="mt-1 line-clamp-3 text-body font-medium text-fg [overflow-wrap:anywhere]" title={review.summary.length > 120 ? review.summary : undefined}>
        {review.summary}
      </h3>
      <p className="mt-0.5 text-caption text-fg-tertiary">
        {sources[review.source]}.{pending && ' Nothing reaches a run until you keep it.'}
      </p>

      <ul aria-label="Files" className="mt-3 flex flex-col border-t border-border pt-2">
        {files.map((file) => (
          <FileRow key={file.path} file={file} open={open.has(file.path)} onToggle={() => toggle(file.path)} diff={diffs} />
        ))}
      </ul>
      {folded && (
        <button type="button" onClick={() => setAll(true)} className="mt-1 text-caption text-fg underline underline-offset-2 tabular-nums">
          Show all {formatCount(review.files.length)} files
        </button>
      )}

      {review.safety.length > 0 && (
        <div className="mt-3 flex min-w-0 items-start gap-2 text-caption">
          <ShieldAlert className="mt-px size-3.5 shrink-0 text-fg-tertiary" strokeWidth={1.75} aria-hidden />
          <div className="min-w-0">
            <p className="text-fg">Gate changes still wait for your confirm in the app.</p>
            <ul className="mt-0.5 text-fg-secondary">
              {review.safety.map((change, index) => (
                <li key={`${change.what}-${index}`} className="line-clamp-2 [overflow-wrap:anywhere]" title={[change.before, change.after].filter(Boolean).join(' → ')}>
                  {change.what}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {error && (
        <Notice tone="failed" className="mt-3">
          {error}
        </Notice>
      )}
      {pending ? (
        <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
          {preview && isDashboardReview(review) && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="ghost" className="mr-auto" disabled={busy !== null} onClick={() => showReview(review.suiteId, review.id, 'preview')}>
                  <Eye strokeWidth={1.75} aria-hidden />
                  Preview
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top" align="start" className="max-w-64">
                Shows the dashboard with this change, before you keep it.
              </TooltipContent>
            </Tooltip>
          )}
          <LoadingButton loading={busy === 'discard'} disabled={busy === 'keep'} onClick={() => void decide(false)}>
            Discard
          </LoadingButton>
          <LoadingButton variant="primary" loading={busy === 'keep'} disabled={busy === 'discard'} onClick={() => void decide(true)}>
            Keep
          </LoadingButton>
        </div>
      ) : (
        <p className="mt-3 text-caption text-fg-tertiary">
          {review.state === 'kept' ? 'Kept as one change. History has it, with Undo.' : 'Discarded: the folder was left as it was.'}
        </p>
      )}
    </section>
  );
}

function FileRow({
  file,
  open,
  onToggle,
  diff,
}: {
  file: ChangedPath;
  open: boolean;
  onToggle: () => void;
  diff: ReturnType<typeof useReviewDiff>;
}) {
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

/** The review's files before and after, fetched once something opens. */
function useReviewDiff(reviewId: string, wanted: boolean) {
  const [files, setFiles] = useState<FileDiff[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!wanted || files) return;
    let live = true;
    call('suites.reviewDiff', { reviewId }).then(
      (next) => live && setFiles(next),
      (cause: unknown) => live && setError(errorMessage(cause)),
    );
    return () => {
      live = false;
    };
  }, [reviewId, wanted, files]);
  return { files, error };
}

/**
 * One file's before and after as a line diff: removed lines, then added ones, with three unchanged lines around each
 * change and the rest folded. Greyscale, with − and + in the gutter: a diff line isn't a state (DESIGN.md's Only
 * Colour Rule), and red would read as a failure. Binary, cut and whole-rewrite files say so.
 */
export function FileDiffView({ diff }: { diff: FileDiff }) {
  const [all, setAll] = useState(false);
  const { lines, approximate } = useMemo(() => lineDiff(diff.before, diff.after), [diff.before, diff.after]);
  const rows = useMemo(() => foldUnchanged(lines), [lines]);
  const counts = useMemo(() => diffCounts(lines), [lines]);
  if (diff.binary) return <p className="text-caption text-fg-tertiary">A binary file: there’s no text to compare.</p>;
  if (lines.length === 0) return <p className="text-caption text-fg-tertiary">An empty file.</p>;
  const shown = all ? rows : rows.slice(0, ROWS_SHOWN);

  return (
    <div className="min-w-0">
      <p className="mb-1 text-caption text-fg-tertiary tabular-nums">
        {counts.added > 0 && `${formatCount(counts.added)} added`}
        {counts.added > 0 && counts.removed > 0 && ', '}
        {counts.removed > 0 && `${formatCount(counts.removed)} removed`}
        {approximate && '. Too different to line up, so it shows as removed, then added'}
        {diff.truncated && '. Cut at 200 KB: the end isn’t shown'}
      </p>
      <div className="overflow-hidden rounded-sm border border-border">
        <table className="w-full table-fixed border-collapse font-mono text-caption">
          <colgroup>
            <col className="w-10" />
            <col className="w-5" />
            <col />
          </colgroup>
          <tbody>
            {shown.map((row, index) => (
              <Row key={index} row={row} />
            ))}
          </tbody>
        </table>
      </div>
      {shown.length < rows.length && (
        <button type="button" onClick={() => setAll(true)} className="mt-1 text-caption text-fg underline underline-offset-2 tabular-nums">
          Show all {formatCount(rows.length)} lines
        </button>
      )}
    </div>
  );
}

function Row({ row }: { row: DiffRow }) {
  if (row.kind === 'skip') {
    return (
      <tr className="bg-bg-subtle text-fg-tertiary">
        <td colSpan={3} className="px-2 py-0.5 font-sans tabular-nums">
          {formatCount(row.count)} unchanged {row.count === 1 ? 'line' : 'lines'}
        </td>
      </tr>
    );
  }
  const tone = row.kind === 'add' ? 'bg-bg-emphasis text-fg' : row.kind === 'del' ? 'bg-bg-subtle text-fg-tertiary' : 'text-fg-secondary';
  return (
    <tr className={tone}>
      <td className="px-1.5 text-right align-top text-fg-tertiary tabular-nums select-none">{row.after ?? row.before}</td>
      <td aria-label={row.kind === 'add' ? 'Added' : row.kind === 'del' ? 'Removed' : undefined} className="text-center align-top select-none">
        {row.kind === 'add' ? '+' : row.kind === 'del' ? '−' : ''}
      </td>
      <td className="pr-2 align-top whitespace-pre-wrap [overflow-wrap:anywhere]">{row.text || ' '}</td>
    </tr>
  );
}

/**
 * A review by id, kept current by `history.changed`: the chat's review item. A suite chat knows its suite; the
 * app chat's item carries only the review id, so it looks through the suites' reviews once.
 */
export function LiveReviewCard({ reviewId, suiteId, className }: { reviewId: string; suiteId: SuiteId | null; className?: string }) {
  const [review, setReview] = useState<PendingReview | null>(null);
  const [owner, setOwner] = useState<SuiteId | null>(suiteId);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const find = async () => {
      try {
        if (owner) {
          const list = await call('suites.reviews', { suiteId: owner });
          if (live) setReview(list.find((r) => r.id === reviewId) ?? null);
          if (live && !list.some((r) => r.id === reviewId)) setError('That edit is no longer listed.');
          return;
        }
        const suites: SuiteSummary[] = await call('suites.list', {});
        for (const p of suites) {
          const list = await call('suites.reviews', { suiteId: p.id }).catch(() => []);
          const found = list.find((r) => r.id === reviewId);
          if (found && live) {
            setOwner(p.id);
            setReview(found);
            return;
          }
        }
        if (live) setError('That edit is no longer listed.');
      } catch (cause) {
        if (live) setError(errorMessage(cause));
      }
    };
    void find();
    const stop = listen((event) => {
      if (event.name === 'history.changed' && (owner === null || event.payload.suiteId === owner)) void find();
    });
    return () => {
      live = false;
      stop();
    };
  }, [reviewId, owner]);

  if (!review) {
    return (
      <div className={cn('rounded-md border border-border bg-bg p-4', className)}>
        {error ? (
          <p className="text-caption text-fg-tertiary">{error}</p>
        ) : (
          <div aria-busy aria-label="Loading the edit" className="flex flex-col gap-2">
            <Skeleton className="h-3 w-40" />
            <Skeleton className="h-4 w-64 max-w-full" />
            <Skeleton className="mt-2 h-3 w-48" />
          </div>
        )}
      </div>
    );
  }
  return <ReviewCard review={review} variant="chat" onReview={setReview} className={className} />;
}

/** The chat edits still waiting for Keep or Discard, at the top of History. Nothing when there are none. */
export function PendingReviews({ suiteId, preview = true, className }: { suiteId: SuiteId; preview?: boolean; className?: string }) {
  const [reviews, setReviews] = useState<PendingReview[]>([]);
  useEffect(() => {
    let live = true;
    const load = () => call('suites.reviews', { suiteId }).then((list) => live && setReviews(list.filter((r) => r.state === 'pending')), () => {});
    void load();
    const stop = listen((event) => {
      if (event.name === 'history.changed' && event.payload.suiteId === suiteId) void load();
    });
    return () => {
      live = false;
      stop();
    };
  }, [suiteId]);
  if (reviews.length === 0) return null;
  return (
    <section aria-label="Chat edits waiting for you" className={cn('flex flex-col gap-3', className)}>
      <h3 className="text-label text-fg">
        Chat edits waiting for you <span className="font-normal text-fg-tertiary tabular-nums">{formatCount(reviews.length)}</span>
      </h3>
      {reviews.map((review) => (
        <ReviewCard
          key={review.id}
          review={review}
          variant="chat"
          preview={preview}
          onReview={(next) => setReviews((current) => (next.state === 'pending' ? current.map((r) => (r.id === next.id ? next : r)) : current.filter((r) => r.id !== next.id)))}
        />
      ))}
    </section>
  );
}

