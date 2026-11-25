import type { RunId, RunInfo, Tier } from '@dashagent/types';
import { LoadingButton, Notice, type ButtonProps } from '@dashagent/ui';
import { useState, type ReactNode } from 'react';
import { runScript, runTask } from '../../react/actions';
import { useNow, useRun } from '../../react/hooks';
import { isActive } from '../../react/live';
import { formatDuration, runMark } from '../format';
import { MessageIcon, TerminalIcon } from '../icons';
import { StatusMark } from '../status-mark';
import { errorMessage } from './util';

/** The run a button started, live: its status and time, beside the button. */
function Started({ runId }: { runId: RunId }) {
  const run = useRun(runId).data;
  const now = useNow(run ? isActive(run) : false);
  if (!run) return null;
  const mark = runMark(run);
  return (
    <span className="appear flex min-w-0 items-center gap-1.5 text-caption text-fg-secondary tabular-nums" aria-live="polite">
      <StatusMark mark={mark} />
      <span className="truncate">
        {mark.label} · {formatDuration((run.endedAt ?? now) - run.startedAt)}
        {run.steps[0]?.summary && !isActive(run) ? ` · ${run.steps[0].summary}` : ''}
      </span>
    </span>
  );
}

function ActionButton({
  start,
  icon,
  children,
  variant = 'secondary',
  disabled,
}: {
  start: () => Promise<RunInfo>;
  icon: ReactNode;
  children: ReactNode;
  variant?: ButtonProps['variant'];
  disabled?: boolean;
}) {
  const [runId, setRunId] = useState<RunId | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const go = async () => {
    setStarting(true);
    setError(null);
    try {
      setRunId((await start()).id);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setStarting(false);
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <LoadingButton variant={variant} loading={starting} disabled={disabled} onClick={() => void go()}>
          {icon}
          {children}
        </LoadingButton>
        {runId && <Started runId={runId} />}
      </div>
      {error && <Notice tone="failed">{error}</Notice>}
    </div>
  );
}

/**
 * Hands a fixed task to the pipeline's agent: `prompt` is what it should do. The task runs as its own run (kept in
 * History, with its cost and Undo), and its status shows beside the button.
 */
export function TaskButton({
  title,
  prompt,
  tier,
  children,
  variant,
  disabled,
}: {
  /** The run's name in History, such as "Find new topics". */
  title: string;
  prompt: string;
  tier?: Tier;
  /** The button's label. Defaults to the title. */
  children?: ReactNode;
  variant?: ButtonProps['variant'];
  disabled?: boolean;
}) {
  return (
    <ActionButton variant={variant} disabled={disabled} icon={<MessageIcon aria-hidden />} start={() => runTask({ title, prompt, ...(tier ? { tier } : {}) })}>
      {children ?? title}
    </ActionButton>
  );
}

/** Runs a script from `scripts/` or `bin/` with the pipeline's keys, as its own run; its last output line shows beside it. */
export function ScriptButton({
  path,
  args,
  children,
  variant,
  disabled,
}: {
  path: string;
  args?: string[];
  children?: ReactNode;
  variant?: ButtonProps['variant'];
  disabled?: boolean;
}) {
  return (
    <ActionButton variant={variant} disabled={disabled} icon={<TerminalIcon aria-hidden />} start={() => runScript({ path, ...(args ? { args } : {}) })}>
      {children ?? path.split('/').at(-1)}
    </ActionButton>
  );
}

