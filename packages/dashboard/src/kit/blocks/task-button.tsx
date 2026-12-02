import { runElapsedMs, type InputValues, type RecordRow, type RunId, type RunInfo, type Tier } from '@halfdesk/types';
import { cn, LoadingButton, Notice, type ButtonProps } from '@halfdesk/ui';
import { useRef, useState, type ReactNode } from 'react';
import { runTask, showApproval } from '../../react/actions';
import { useNow, useRun, useSuite } from '../../react/hooks';
import { isActive } from '../../react/live';
import { useActiveRuns } from '../../react/runs-live';
import { formatDuration, isHeld, runMark } from '../format';
import { MessageIcon } from '../icons';
import { buttonState } from '../run-stages';
import { StatusMark } from '../status-mark';
import { errorMessage } from './util';

/** True when a run came from this row, or from no row when the button has none. */
export function sameRow(run: RunInfo, collection: string | undefined, record: RecordRow | undefined): boolean {
  return record ? run.record?.collection === collection && run.record?.id === record.id : !run.record;
}

/** True when the run has the button's fixed inputs (a missing or null one fixes nothing). */
export function sameInputs(run: RunInfo, inputs: Readonly<Record<string, unknown>> = {}): boolean {
  return Object.entries(inputs).every(([key, value]) => value === null || value === undefined || JSON.stringify(run.inputs[key]) === JSON.stringify(value));
}

/**
 * The run a button stands for: the newest going run it matches, from `useActiveRuns`, so a button that remounts (a
 * page switch, a reload) still shows the run it started, and one started elsewhere (the chat, a schedule) shows too.
 * A run held for its agent's plan limit doesn't hold the button: another can start.
 */
export function useButtonRun(matches: (run: RunInfo) => boolean): RunInfo | null {
  return useActiveRuns().data?.find((run) => isActive(run) && !isHeld(run) && matches(run)) ?? null;
}

/**
 * A button turned into its run while the run goes: the running dot and "Running · stage", or "Waiting for you" at a
 * gate. `click` opens the app's approval sheet on that gate; while the run just goes, a click does nothing.
 */
export function useRunInPlace(going: RunInfo | null, title?: ReactNode) {
  const suite = useSuite().data;
  const agents = suite?.agents;
  const workflows = suite?.workflows;
  const button = useRef<HTMLButtonElement>(null);
  // The width it had when it started, kept while its run goes, so the row doesn't move.
  const [width, setWidth] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const state = going ? buttonState(going, { agents, workflows }, typeof title === 'string' ? title : undefined) : null;
  return {
    button,
    state,
    error,
    /** Call as the run starts. */
    hold: () => setWidth(button.current?.offsetWidth ?? null),
    style: state && width ? { width } : undefined,
    async click() {
      setError(null);
      const gate = going?.status === 'waiting' ? going.gates.find((item) => item.state === 'pending') : undefined;
      // The frame never approves: the app's sheet does (M5b).
      if (going && gate) await showApproval({ runId: going.id, stepId: gate.stepId }).catch((cause: unknown) => setError(errorMessage(cause)));
    },
  };
}

/**
 * Lets a loading button's label give way inside a fixed width: its spinner grid and label row may shrink, so a long
 * stage truncates instead of spilling out of the button.
 */
export const FIT_LABEL = '[&>span]:min-w-0 [&>span]:grid-cols-[minmax(0,1fr)] [&>span>span]:max-w-full';

/** The button's label while its run goes: the run's dot and its words, cut at the button's width. */
export function RunInPlaceLabel({ state }: { state: NonNullable<ReturnType<typeof useRunInPlace>['state']> }) {
  return (
    <>
      <StatusMark mark={state.mark} />
      <span className="max-w-60 min-w-0 truncate" title={state.detail === state.text ? state.text : `${state.text} ${state.detail}`}>
        {state.text}
      </span>
    </>
  );
}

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
        {!compact && ` · ${formatDuration(runElapsedMs(run, now))}`}
        {!compact && result && !isActive(run) ? ` · ${result}` : ''}
      </span>
    </span>
  );
}

/**
 * A button that starts a run and turns into it while it goes ("Running · stage", "Waiting for you"). `matches` says
 * which going run is its own. When the run ends, the label comes back, and the run panel's row has the outcome.
 */
export function StartButton({
  start,
  matches,
  icon,
  children,
  variant = 'secondary',
  size,
  disabled,
  onStarted,
}: {
  start: () => Promise<RunInfo>;
  matches: (run: RunInfo) => boolean;
  icon: ReactNode;
  children: ReactNode;
  variant?: ButtonProps['variant'];
  size?: ButtonProps['size'];
  disabled?: boolean;
  onStarted?: (run: RunInfo) => void;
}) {
  const going = useButtonRun(matches);
  const inPlace = useRunInPlace(going, children);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const go = async () => {
    if (going) return inPlace.click();
    inPlace.hold();
    setStarting(true);
    setError(null);
    try {
      // Started first: `onStarted?.(await start())` would skip the start when there is no onStarted.
      const run = await start();
      onStarted?.(run);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setStarting(false);
    }
  };

  const problem = error ?? inPlace.error;
  return (
    <div className="flex min-w-0 flex-col items-start gap-1.5">
      <LoadingButton
        ref={inPlace.button}
        variant={variant}
        size={size}
        loading={starting}
        disabled={disabled && !going}
        aria-live="polite"
        style={inPlace.style}
        className={cn('max-w-full', FIT_LABEL)}
        onClick={() => void go()}
      >
        {inPlace.state ? (
          <RunInPlaceLabel state={inPlace.state} />
        ) : (
          <>
            {icon}
            <span className="max-w-60 truncate">{children}</span>
          </>
        )}
      </LoadingButton>
      {problem && <Notice tone="failed">{problem}</Notice>}
    </div>
  );
}

/**
 * Hands a fixed task to the suite's agent: `prompt` is what it should do. With `agents`, an orchestrator runs it
 * with those subagents (from any workflow), up to `maxTurns` subagent turns. The task runs as its own run (kept in
 * History, with its messages, cost and Undo). While it goes, the button turns into it: "Running · stage", or "Waiting
 * for you", which opens the approval. With `record` (and its `collection`), the run is linked to that data row.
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
  /** Subagent names (`useSuite().data.agents`). Without them, the agent works alone. */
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
    <StartButton
      variant={variant}
      size={size}
      disabled={disabled}
      onStarted={onStarted}
      matches={(run) => run.kind === 'task' && run.task?.title === title && sameRow(run, collection, record) && sameInputs(run, inputs)}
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
    </StartButton>
  );
}
