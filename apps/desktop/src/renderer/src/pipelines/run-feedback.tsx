import type { FeedbackVerdict, LearningJob, RunInfo } from '@dashagent/types';
import { MessageSquare, ThumbsDown, ThumbsUp, type LucideIcon } from 'lucide-react';
import { useId, useState } from 'react';
import { Textarea } from '@dashagent/ui';
import { Notice } from '@dashagent/ui';
import { LoadingButton, Spinner } from '@dashagent/ui';
import { call, errorMessage } from '@/lib/data';
import { formatAgo, formatCount } from '@dashagent/ui';

const SHOWN = 3;

const verdicts: Record<FeedbackVerdict, { label: string; icon: LucideIcon }> = {
  approve: { label: 'Approved', icon: ThumbsUp },
  reject: { label: 'Rejected', icon: ThumbsDown },
  comment: { label: 'Comment', icon: MessageSquare },
};

/**
 * What the user thought of a finished run: approve, reject or comment, and what they already said. A comment becomes a
 * rule (M6); while that job works, a quiet line says so here, where the words were given.
 */
export function RunFeedback({ run, onRun, learning = [] }: { run: RunInfo; onRun: (run: RunInfo) => void; learning?: LearningJob[] }) {
  const fieldId = useId();
  const [text, setText] = useState('');
  const [sending, setSending] = useState<FeedbackVerdict | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const now = Date.now();
  // The latest few, with the earlier ones a click away.
  const hidden = all ? 0 : Math.max(0, run.feedback.length - SHOWN);

  const send = async (verdict: FeedbackVerdict) => {
    setSending(verdict);
    setError(null);
    try {
      onRun(await call('runs.feedback', { runId: run.id, verdict, comment: text.trim() || null }));
      setText('');
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setSending(null);
    }
  };

  return (
    <section aria-labelledby={`${fieldId}-title`} className="appear">
      <h3 id={`${fieldId}-title`} className="text-label text-fg">
        Feedback
      </h3>
      {run.feedback.length > 0 ? (
        <ul className="mt-2 flex flex-col gap-2">
          {hidden > 0 && (
            <li>
              <button type="button" onClick={() => setAll(true)} className="text-caption text-fg underline underline-offset-2">
                Show {formatCount(hidden)} earlier
              </button>
            </li>
          )}
          {run.feedback.slice(hidden).map((item, index) => {
            const { label, icon: Icon } = verdicts[item.verdict];
            return (
              <li key={`${item.at}-${index}`} className="flex min-w-0 items-start gap-2 text-caption">
                <Icon className="mt-px size-3.5 shrink-0 text-fg-tertiary" strokeWidth={1.75} aria-hidden />
                <p className="min-w-0 text-fg-secondary [overflow-wrap:anywhere]">
                  <span className="text-fg">{label}</span>
                  <span className="text-fg-tertiary"> · {formatAgo(item.at, now)}</span>
                  {item.comment && <span className="block whitespace-pre-line text-fg-secondary">{item.comment}</span>}
                </p>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="mt-0.5 text-caption text-fg-tertiary">Tell the pipeline how this run went. It's kept with the run.</p>
      )}

      <label htmlFor={fieldId} className="sr-only">
        Feedback comment
      </label>
      <Textarea
        id={fieldId}
        value={text}
        rows={2}
        maxLength={4000}
        disabled={sending !== null}
        placeholder="What worked, and what should change next time?"
        onChange={(event) => setText(event.target.value)}
        className="mt-3 min-h-14"
      />
      <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
        <LoadingButton size="sm" loading={sending === 'comment'} disabled={sending !== null || !text.trim()} onClick={() => void send('comment')}>
          Comment
        </LoadingButton>
        <LoadingButton size="sm" loading={sending === 'reject'} disabled={sending !== null && sending !== 'reject'} onClick={() => void send('reject')}>
          <ThumbsDown strokeWidth={1.75} aria-hidden />
          Reject
        </LoadingButton>
        <LoadingButton size="sm" loading={sending === 'approve'} disabled={sending !== null && sending !== 'approve'} onClick={() => void send('approve')}>
          <ThumbsUp strokeWidth={1.75} aria-hidden />
          Approve
        </LoadingButton>
      </div>
      {learning.length > 0 && (
        <p role="status" className="mt-2 flex items-center gap-2 text-caption text-fg-tertiary">
          <Spinner />
          Learning from your feedback…
        </p>
      )}
      {error && (
        <Notice tone="failed" className="mt-2">
          Couldn't save your feedback: {error}
        </Notice>
      )}
    </section>
  );
}
