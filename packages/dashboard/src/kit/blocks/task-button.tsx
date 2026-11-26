import type { InputValues, RecordRow, RunId, RunInfo, Tier } from '@dashagent/types';
import { LoadingButton, Notice, type ButtonProps } from '@dashagent/ui';
import { useState, type ReactNode } from 'react';
import { runScript, runTask } from '../../react/actions';
import { useNow, useRun } from '../../react/hooks';
import { isActive } from '../../react/live';
import { formatDuration, runMark } from '../format';
import { MessageIcon, TerminalIcon } from '../icons';
import { StatusMark } from '../status-mark';
import { errorMessage } from './util';

/**
 * The run a button started, live: its status and time, beside the button. `compact` (in a table row) shows the status
 * only, without the time and the result.
 */
export function Started({ runId, compact = false }: { runId: RunId; compact?: boolean }) {
  const run = useRun(runId).data;
  const now = useNow(run ? isActive(run) && !compact : false);
  if (!run) return null;
  const mark = runMark(run);
  const result = run.steps.at(-1)?.summary;
  return (
    <span className="appear flex min-w-0 items-center gap-1.5 text-caption text-fg-secondary tabular-nums" aria-live="polite">
      <StatusMark mark={mark} />
      <span className="truncate" title={result ?? undefined}>
        {mark.label}
        {!compact && ` · ${formatDuration((run.endedAt ?? now) - run.startedAt)}`}
        {!compact && result && !isActive(run) ? ` · ${result}` : ''}
      </span>
    </span>
  );
}

export function ActionButton({
  start,
  icon,
  children,
  variant = 'secondary',
  size,
  disabled,
  onStarted,
}: {
  start: () => Promise<RunInfo>;
  icon: ReactNode;
  children: ReactNode;
  variant?: ButtonProps['variant'];
  size?: ButtonProps['size'];
  disabled?: boolean;
  onStarted?: (run: RunInfo) => void;
}) {
  const [runId, setRunId] = useState<RunId | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const go = async () => {
    setStarting(true);
    setError(null);
    try {
      const run = await start();
      setRunId(run.id);
      onStarted?.(run);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setStarting(false);
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <LoadingButton variant={variant} size={size} loading={starting} disabled={disabled} onClick={() => void go()}>
          {icon}
          {children}
        </LoadingButton>
        {runId && <Started runId={runId} compact={size === 'sm'} />}
      </div>
      {error && <Notice tone="failed">{error}</Notice>}
    </div>
  );
}

/**
 * Hands a fixed task to the pipeline's agent: `prompt` is what it should do. With `agents`, an orchestrator runs it
 * with those subagents (from any workflow), up to `maxTurns` subagent turns. The task runs as its own run (kept in
 * History, with its messages, cost and Undo), and its status shows beside the button. With `record` (and its
 * `collection`), the run is linked to that data row.
 */
export function TaskButton({
  title,
  prompt,
  tier,
  agents,
  inputs,
  maxTurns,
  collection,
  record,
  children,
  variant,
  size,
  disabled,
  onStarted,
}: {
  /** The run's name in History, such as "Find new topics". */
  title: string;
  prompt: string;
  tier?: Tier;
  /** Subagent names (`usePipeline().data.agents`). Without them, the agent works alone. */
  agents?: string[];
  inputs?: InputValues;
  /** The most subagent turns, 1 to 100 (20 by default). */
  maxTurns?: number;
  /** The collection `record` belongs to. */
  collection?: string;
  record?: RecordRow;
  /** The button's label. Defaults to the title. */
  children?: ReactNode;
  variant?: ButtonProps['variant'];
  size?: ButtonProps['size'];
  disabled?: boolean;
  onStarted?: (run: RunInfo) => void;
}) {
  return (
    <ActionButton
      variant={variant}
      size={size}
      disabled={disabled}
      onStarted={onStarted}
      icon={<MessageIcon aria-hidden />}
      start={() =>
        runTask({
          title,
          prompt,
          ...(tier ? { tier } : {}),
          ...(agents && agents.length > 0 ? { agents } : {}),
          ...(inputs ? { inputs } : {}),
          ...(maxTurns ? { maxTurns } : {}),
          ...(collection && record ? { record: { collection, id: record.id } } : {}),
        })
      }
    >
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
  size,
  disabled,
}: {
  path: string;
  args?: string[];
  children?: ReactNode;
  variant?: ButtonProps['variant'];
  size?: ButtonProps['size'];
  disabled?: boolean;
}) {
  return (
    <ActionButton variant={variant} size={size} disabled={disabled} icon={<TerminalIcon aria-hidden />} start={() => runScript({ path, ...(args ? { args } : {}) })}>
      {children ?? path.split('/').at(-1)}
    </ActionButton>
  );
}
