import type { RunId, RunInfo } from '@dashagent/types';
import { History } from 'lucide-react';
import { formatDuration } from '@/lib/format';
import { formatAgo, formatCount } from '@dashagent/ui';
import { cn } from '@dashagent/ui';
import { isActive, runMark, usageParts } from './describe';
import { StatusMark } from './status-mark';

/** Every run of the pipeline, newest first. Picking one shows it in the Run tab. */
export function RunHistory({
  runs,
  shownId,
  onPick,
}: {
  runs: RunInfo[];
  shownId: RunId | null;
  onPick: (run: RunInfo, fromKeyboard: boolean) => void;
}) {
  const now = Date.now();
  if (runs.length === 0) {
    return (
      <div className="flex flex-col items-center px-4 py-12 text-center">
        <History className="size-5 text-fg-tertiary" strokeWidth={1.75} aria-hidden />
        <h3 className="mt-4 text-title-sm text-fg">No runs yet</h3>
        <p className="mt-1 text-body text-balance text-fg-secondary">Each run shows here with its status, time and cost, so you can go back to it.</p>
      </div>
    );
  }
  return (
    <>
      <p className="px-4 pt-3 pb-1 text-caption text-fg-tertiary tabular-nums">
        {formatCount(runs.length)} {runs.length === 1 ? 'run' : 'runs'}
      </p>
      <ul aria-label="Runs" className="px-2 pb-4">
        {runs.map((run) => {
          const mark = runMark(run.status);
          const cost = usageParts(run.usage)[1];
          const elapsed = (run.endedAt ?? now) - run.startedAt;
          const current = run.id === shownId;
          return (
            <li key={run.id}>
              <button
                type="button"
                aria-current={current || undefined}
                onClick={(event) => onPick(run, event.detail === 0)}
                className={cn(
                  'flex w-full min-w-0 items-start gap-2.5 rounded-sm px-2 py-2 text-left transition-colors duration-120 ease-out',
                  current ? 'bg-bg-emphasis' : 'hover:bg-bg-muted',
                )}
              >
                <StatusMark mark={mark} className="mt-[3px]" />
                <span className="min-w-0 flex-1">
                  <span className="flex min-w-0 items-baseline justify-between gap-3">
                    <span className="text-body font-medium text-fg tabular-nums">Run {run.number}</span>
                    <span className="shrink-0 text-caption whitespace-nowrap text-fg-tertiary tabular-nums">
                      {[isActive(run) ? null : formatDuration(elapsed), cost].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  <span className="block truncate text-caption text-fg-tertiary">
                    <span className="text-fg-secondary">{mark.label}</span>
                    {` · ${formatAgo(run.startedAt, now).replace(/^on /, '')}`}
                    {run.feedback.length > 0 && ` · ${feedbackNote(run)}`}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function feedbackNote(run: RunInfo): string {
  const last = run.feedback.at(-1)!;
  return last.verdict === 'approve' ? 'Approved' : last.verdict === 'reject' ? 'Rejected' : 'Commented';
}
