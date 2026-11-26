import type { LearningJob, PipelineId, RulesInfo } from '@dashagent/types';
import { Check, Info, Undo2, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type HTMLAttributes, type ReactNode } from 'react';
import { Button, cn, formatCount, LoadingButton, Notice, Spinner, StatusDot, Tooltip, TooltipContent, TooltipTrigger } from '@dashagent/ui';
import { call, errorMessage, listen } from '@/lib/data';
import { ruleNotice } from '@/dashboards/describe';

/** Rules shown before "Show all". */
const RULES_SHOWN = 5;
const active = (job: LearningJob) => job.status === 'queued' || job.status === 'working';

/**
 * The pipeline's rules and learning jobs (M6), kept current by `learning.changed` and `history.changed`. `ended` holds
 * the jobs that finished while this view was open, for their notices; jobs that ended before stay quiet.
 */
export function useLearning(pipelineId: PipelineId) {
  const [info, setInfo] = useState<RulesInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [jobs, setJobs] = useState<LearningJob[]>([]);
  const [ended, setEnded] = useState<LearningJob[]>([]);
  const seen = useRef(new Set<string>());

  const load = useCallback(
    () =>
      call('rules.list', { pipelineId }).then(
        (next) => {
          setInfo(next);
          setError(null);
          setJobs((current) => merge(next.jobs.filter(active), current.filter(active)));
          for (const job of next.jobs) if (active(job)) seen.current.add(job.id);
        },
        (cause: unknown) => setError(errorMessage(cause)),
      ),
    [pipelineId],
  );

  useEffect(() => {
    void load();
    return listen((event) => {
      if (event.name === 'learning.changed' && event.payload.pipelineId === pipelineId) {
        const job = event.payload;
        if (active(job)) {
          seen.current.add(job.id);
          setJobs((current) => merge([job], current));
        } else {
          setJobs((current) => current.filter((j) => j.id !== job.id));
          // A job that started before this view opened still ends here: its notice shows.
          setEnded((current) => [job, ...current.filter((j) => j.id !== job.id)]);
          void load();
        }
      }
      if (event.name === 'history.changed' && event.payload.pipelineId === pipelineId) void load();
    });
  }, [pipelineId, load]);

  const dismiss = useCallback((jobId: string) => setEnded((current) => current.filter((j) => j.id !== jobId)), []);
  return { info, error, jobs, ended, dismiss, reload: load };
}

function merge(next: LearningJob[], current: LearningJob[]): LearningJob[] {
  const byId = new Map(current.map((job) => [job.id, job]));
  for (const job of next) byId.set(job.id, job);
  return [...byId.values()].sort((a, b) => a.queuedAt - b.queuedAt);
}

export type LearningState = ReturnType<typeof useLearning>;

/**
 * Floating notices for the learning loop, newest last: a quiet "Learning from your feedback…" while a job works, then
 * "New rule: … · Undo" when it adds, merges or replaces a rule (decision 7). Words that weren't a lasting preference
 * get a short note that fades; a failed job gets the red dot. The caller places the stack.
 */
export function LearningNotices({
  pipelineId,
  learning,
  working: showWorking = true,
}: {
  pipelineId: PipelineId;
  learning: LearningState;
  /** False where the work shows in place (the action panel's Feedback), so nothing floats over the panel meanwhile. */
  working?: boolean;
}) {
  const working = showWorking ? (learning.jobs.at(-1) ?? null) : null;
  return (
    <>
      {[...learning.ended].reverse().map((job) => (
        <EndedNotice key={job.id} pipelineId={pipelineId} job={job} onDismiss={() => learning.dismiss(job.id)} />
      ))}
      {working && (
        // Quiet: a small chip, not a card. Nothing waits for the user while a job works.
        <p
          key="working"
          role="status"
          className="pointer-events-auto flex items-center gap-2 self-start rounded-sm border border-border bg-bg px-2.5 py-1 text-caption text-fg-secondary shadow-layer transition-opacity duration-180 ease-out starting:opacity-0"
        >
          <Spinner />
          {working.kind === 'consolidate' ? 'Tidying the rules…' : 'Learning from your feedback…'}
          {learning.jobs.length > 1 && <span className="text-fg-tertiary tabular-nums">{formatCount(learning.jobs.length - 1)} more queued</span>}
        </p>
      )}
    </>
  );
}

function EndedNotice({ pipelineId, job, onDismiss }: { pipelineId: PipelineId; job: LearningJob; onDismiss: () => void }) {
  const [undo, setUndo] = useState<'idle' | 'busy' | 'done'>('idle');
  const [error, setError] = useState<string | null>(null);
  const changed = job.status === 'done' && job.change !== null && job.change !== 'none' && job.changeId !== null;

  // Notes with nothing to act on fade after 6s; a new rule after 12s (Undo stays in History). Never while the pointer
  // or focus is on it, and never a failure, which waits to be read.
  const [held, setHeld] = useState(false);
  const after = job.status === 'failed' ? null : (job.status === 'done' && !changed) || undo === 'done' ? 6000 : 12000;
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;
  useEffect(() => {
    if (after === null || held || undo === 'busy') return;
    const timer = setTimeout(() => dismiss.current(), after);
    return () => clearTimeout(timer);
  }, [after, held, undo]);
  const hold = {
    onPointerEnter: () => setHeld(true),
    onPointerLeave: () => setHeld(false),
    onFocus: () => setHeld(true),
    onBlur: () => setHeld(false),
  };

  const revert = async () => {
    if (!job.changeId) return;
    setUndo('busy');
    setError(null);
    try {
      await call('pipelines.undoChange', { pipelineId, changeId: job.changeId });
      setUndo('done');
    } catch (cause) {
      setError(errorMessage(cause));
      setUndo('idle');
    }
  };

  if (job.status === 'failed') {
    return (
      <Card tone="failed" onDismiss={onDismiss} {...hold}>
        <p className="text-body text-fg">{job.kind === 'consolidate' ? 'Couldn’t tidy the rules' : 'Couldn’t learn from your words'}</p>
        {job.error && <p className="mt-0.5 line-clamp-3 text-caption text-fg-secondary [overflow-wrap:anywhere]">{job.error}</p>}
      </Card>
    );
  }
  if (!changed) {
    return (
      <Card icon={Info} onDismiss={onDismiss} {...hold}>
        <p className="text-body text-fg">{job.kind === 'consolidate' ? 'The rules are already tidy' : 'No new rule'}</p>
        {job.summary && <p className="mt-0.5 line-clamp-2 text-caption text-fg-secondary [overflow-wrap:anywhere]">{job.summary}</p>}
      </Card>
    );
  }

  const line = ruleNotice(job.kind === 'consolidate' ? 'Rules tidied' : job.change === 'added' ? 'New rule' : job.change === 'merged' ? 'Rule updated' : 'Rule replaced', job.summary);
  return (
    <Card icon={undo === 'done' ? Undo2 : Check} onDismiss={onDismiss} {...hold}>
      {undo === 'done' ? (
        <p className="text-body text-fg">{job.kind === 'consolidate' ? 'Undone: the rules are as they were.' : 'Undone: the rule is gone.'}</p>
      ) : (
        <div className="flex min-w-0 items-start gap-2">
          <p className="line-clamp-4 min-w-0 flex-1 text-body text-fg [overflow-wrap:anywhere]">
            <span className="font-medium">{line.lead}:</span> {line.text}
          </p>
          <Tooltip>
            <TooltipTrigger asChild>
              <LoadingButton variant="ghost" size="sm" className="-my-1 shrink-0" loading={undo === 'busy'} onClick={() => void revert()}>
                Undo
              </LoadingButton>
            </TooltipTrigger>
            <TooltipContent side="top" align="end">
              Puts rules.md back as it was. History keeps the change.
            </TooltipContent>
          </Tooltip>
        </div>
      )}
      {error && (
        <Notice tone="failed" className="mt-2">
          {error}
        </Notice>
      )}
    </Card>
  );
}

function Card({
  icon: Icon,
  tone,
  onDismiss,
  children,
  ...events
}: {
  icon?: typeof Check;
  tone?: 'failed';
  onDismiss?: () => void;
  children: ReactNode;
} & Pick<HTMLAttributes<HTMLDivElement>, 'onPointerEnter' | 'onPointerLeave' | 'onFocus' | 'onBlur'>) {
  return (
    <div
      {...events}
      role={tone === 'failed' ? 'alert' : 'status'}
      className="pointer-events-auto flex min-w-0 items-start gap-2.5 rounded-md border border-border bg-bg p-3 shadow-layer transition-[opacity,transform] duration-180 ease-out starting:translate-y-1 starting:opacity-0 motion-reduce:starting:translate-y-0"
    >
      {tone === 'failed' ? (
        <StatusDot tone="failed" className="mt-1.5" />
      ) : (
        Icon && <Icon className="mt-0.5 size-4 shrink-0 text-fg-tertiary" strokeWidth={1.75} aria-hidden />
      )}
      <div className="min-w-0 flex-1">{children}</div>
      {onDismiss && (
        <Button variant="ghost" size="sm" className="-mt-1 -mr-1.5 h-6 w-6 shrink-0 px-0" aria-label="Dismiss" onClick={onDismiss}>
          <X strokeWidth={1.75} aria-hidden />
        </Button>
      )}
    </div>
  );
}

/**
 * The rules section of a pipeline's Settings: how many rules it follows and how close the list is to being tidied
 * automatically, the rules themselves (read only; the editor page edits them), and Tidy rules on the strong tier.
 */
export function RulesSection({ pipelineId }: { pipelineId: PipelineId }) {
  const learning = useLearning(pipelineId);
  const { info, error, jobs } = learning;
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tidyError, setTidyError] = useState<string | null>(null);
  const tidying = jobs.some((job) => job.kind === 'consolidate');
  const learningNow = jobs.some((job) => job.kind === 'rule');

  const tidy = async () => {
    setBusy(true);
    setTidyError(null);
    try {
      await call('rules.tidy', { pipelineId });
    } catch (cause) {
      setTidyError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  if (!info) {
    return error ? (
      <Notice tone="failed" action={<Button size="sm" onClick={() => void learning.reload()}>Try again</Button>}>
        Couldn’t read the rules: {error}
      </Notice>
    ) : (
      <p className="text-caption text-fg-tertiary">Reading the rules</p>
    );
  }

  const rules = info.rules;
  const folded = !all && rules.length > RULES_SHOWN + 1;
  const shown = folded ? rules.slice(0, RULES_SHOWN) : rules;
  const near = info.words >= info.consolidateAt * 0.75;

  return (
    <div className="flex flex-col gap-2">
      <p className="text-caption text-fg-secondary">
        Learned from your feedback comments, gates you reject with a reason, and “from now on…” in the chat. Every agent follows them, from the next run.
      </p>
      {rules.length === 0 ? (
        <p className="text-caption text-fg-tertiary">No rules yet.</p>
      ) : (
        <>
          <p className="text-caption text-fg tabular-nums">
            {formatCount(rules.length)} {rules.length === 1 ? 'rule' : 'rules'} ·{' '}
            <span className={cn(!near && 'text-fg-secondary')}>
              {formatCount(info.words)} {near ? `of ${formatCount(info.consolidateAt)} words. Past that, they’re tidied automatically.` : 'words'}
            </span>
          </p>
          <ol aria-label="Rules" className="flex list-decimal flex-col gap-1 pl-5 text-caption text-fg-secondary marker:text-fg-tertiary marker:tabular-nums">
            {shown.map((rule, index) => (
              <li key={`${index}-${rule}`} className="pl-1 [overflow-wrap:anywhere]">
                <span className="line-clamp-3">{rule}</span>
              </li>
            ))}
          </ol>
          {folded && (
            <button type="button" onClick={() => setAll(true)} className="self-start text-caption text-fg underline underline-offset-2 tabular-nums">
              Show all {formatCount(rules.length)}
            </button>
          )}
        </>
      )}
      {(tidying || learningNow) && (
        <p className="flex items-center gap-2 text-caption text-fg-tertiary" aria-live="polite">
          <Spinner />
          {tidying ? 'Tidying the rules on the strong tier…' : 'Learning from your feedback…'}
        </p>
      )}
      <div className="mt-1 flex items-center gap-2">
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="inline-flex" tabIndex={rules.length === 0 ? 0 : undefined}>
              <LoadingButton size="sm" loading={busy} disabled={tidying || rules.length === 0} onClick={() => void tidy()}>
                Tidy rules
              </LoadingButton>
            </span>
          </TooltipTrigger>
          <TooltipContent side="bottom" align="start" className="max-w-64">
            {rules.length === 0 ? 'Nothing to tidy yet.' : 'Merges duplicates and shortens the list on the strong tier. You can undo it.'}
          </TooltipContent>
        </Tooltip>
      </div>
      {tidyError && <Notice tone="failed">{tidyError}</Notice>}
    </div>
  );
}
