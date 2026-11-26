import type { FeedbackVerdict, RunId } from '@dashagent/types';
import { formatAgo, formatCount, LoadingButton, Notice, Textarea } from '@dashagent/ui';
import { useId, useState } from 'react';
import { feedback } from '../../react/actions';
import { useRun } from '../../react/hooks';
import { CheckIcon, MessageIcon, XIcon } from '../icons';
import { Outcome } from './outcome';
import { errorMessage } from './util';

const SHOWN = 3;

const verdicts: Record<FeedbackVerdict, { label: string; icon: typeof CheckIcon }> = {
  approve: { label: 'Approved', icon: CheckIcon },
  reject: { label: 'Rejected', icon: XIcon },
  comment: { label: 'Comment', icon: MessageIcon },
};

/**
 * What you thought of a run: approve, reject or comment, and what you already said. It's kept with the run. Under
 * it, the run's Outcome (M6) when the pipeline declares `outcomes:`.
 */
export function Feedback({ runId }: { runId: RunId }) {
  const fieldId = useId();
  const run = useRun(runId).data;
  const [text, setText] = useState('');
  const [sending, setSending] = useState<FeedbackVerdict | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  if (!run) return null;
  const now = Date.now();
  const hidden = all ? 0 : Math.max(0, run.feedback.length - SHOWN);

  const send = async (verdict: FeedbackVerdict) => {
    setSending(verdict);
    setError(null);
    try {
      await feedback({ runId, verdict, comment: text.trim() || null });
      setText('');
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setSending(null);
    }
  };

  return (
    <section aria-labelledby={`${fieldId}-title`}>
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
                <Icon className="mt-px size-3.5 shrink-0 text-fg-tertiary" aria-hidden />
                <p className="min-w-0 text-fg-secondary [overflow-wrap:anywhere]">
                  <span className="text-fg">{label}</span>
                  <span className="text-fg-tertiary"> · {formatAgo(item.at, now)}</span>
                  {item.comment && <span className="block whitespace-pre-line text-fg-secondary select-text">{item.comment}</span>}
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
          <XIcon aria-hidden />
          Reject
        </LoadingButton>
        <LoadingButton size="sm" loading={sending === 'approve'} disabled={sending !== null && sending !== 'approve'} onClick={() => void send('approve')}>
          <CheckIcon aria-hidden />
          Approve
        </LoadingButton>
      </div>
      {error && (
        <Notice tone="failed" className="mt-2">
          Couldn't save your feedback: {error}
        </Notice>
      )}
      <div className="mt-6 empty:hidden">
        <Outcome runId={runId} />
      </div>
    </section>
  );
}
