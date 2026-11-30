import type { OrchestratorState, OrchestratorStatus as Status } from '@dashagent/types';
import { RotateCw } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Button, cn, Popover, PopoverContent, PopoverTrigger, StatusDot, Tooltip, TooltipContent, TooltipTrigger, type StatusTone } from '@dashagent/ui';
import { formatDuration } from '@/lib/format';
import { useOrchestratorStatus } from '@/lib/use-orchestrator-status';

// Amber means "needs the user", so the transitional states stay grey.
const display: Record<OrchestratorState, { label: string; tone: StatusTone }> = {
  starting: { label: 'Starting', tone: 'idle' },
  running: { label: 'Running', tone: 'running' },
  stopping: { label: 'Stopping', tone: 'idle' },
  stopped: { label: 'Stopped', tone: 'idle' },
  failed: { label: 'Failed', tone: 'failed' },
};
const labels = Object.values(display).map((d) => d.label);

/** A start that takes longer than this shows in the top bar; a quick one never does. */
const SLOW_START_MS = 2500;

/**
 * The orchestrator in the top bar, only when it isn't simply running: a slow start, stopping, stopped or failed, with
 * its dot and label, details in a popover, and Restart. While it runs it takes no room, so the agents button keeps the
 * bar's right end. Once shown, it stays through the restart's start, so it doesn't blink out and back.
 */
export function OrchestratorStatus() {
  const { status, restart, restarting, restartError } = useOrchestratorStatus();
  const [open, setOpen] = useState(false);
  const [hovered, setHovered] = useState(false);
  // An action started from the keyboard appears at once (DESIGN.md motion grammar).
  const [instant, setInstant] = useState(false);
  // Closing the popover returns focus to the trigger; that alone shouldn't pop the tooltip up.
  const tooltipMuted = useRef(false);

  const state = status?.state ?? 'starting';
  const shown = useShown(status?.state ?? null) || open;
  const { label, tone } = display[state];
  const canRestart = status !== null && !restarting && state !== 'starting' && state !== 'stopping';
  const showRestart = state === 'failed' || state === 'stopped';

  const onTriggerKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Enter' || event.key === ' ') setInstant(true);
  };
  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) tooltipMuted.current = true;
  };
  const unmuteTooltip = () => {
    tooltipMuted.current = false;
  };

  if (!shown) return null;

  return (
    <div className="flex items-center gap-2 transition-opacity duration-180 ease-out starting:opacity-0 motion-reduce:duration-120">
      {/* The slot is always there, so the indicator never moves when Restart appears. */}
      <div
        inert={!showRestart}
        className={cn(
          'transition-[opacity,scale] duration-180 ease-out motion-reduce:transition-opacity motion-reduce:duration-120',
          showRestart ? 'opacity-100' : 'scale-96 opacity-0 motion-reduce:scale-100',
        )}
      >
        <Button size="sm" onClick={restart} disabled={!canRestart} className={cn(!showRestart && 'drag')}>
          <RotateCw strokeWidth={1.75} />
          Restart
        </Button>
      </div>

      <Popover open={open} onOpenChange={onOpenChange}>
        <Tooltip
          open={hovered && !open}
          onOpenChange={(next) => setHovered(next && !tooltipMuted.current)}
          delayDuration={500}
        >
          <TooltipTrigger asChild>
            <PopoverTrigger asChild>
              <button
                type="button"
                onPointerDown={() => setInstant(false)}
                onKeyDown={onTriggerKeyDown}
                onPointerEnter={unmuteTooltip}
                onBlur={unmuteTooltip}
                className="pressable no-drag flex h-7 items-center gap-2 rounded-sm px-2 text-body text-fg-secondary hover:bg-bg-muted hover:text-fg aria-expanded:bg-bg-emphasis aria-expanded:text-fg"
              >
                <StatusDot tone={tone} pulse={state === 'running'} />
                <StackedLabel labels={labels} current={label} />
                <span className="sr-only">Background service: {label}</span>
              </button>
            </PopoverTrigger>
          </TooltipTrigger>
          <TooltipContent side="bottom" align="end">
            Background service status
          </TooltipContent>
        </Tooltip>

        <PopoverContent
          align="end"
          instant={instant}
          onEscapeKeyDown={() => setInstant(true)}
          onPointerDownOutside={() => setInstant(false)}
          className="w-72 p-3"
        >
          {status && (
            <StatusDetails
              status={status}
              label={label}
              tone={tone}
              open={open}
              canRestart={canRestart}
              restart={restart}
              restartError={restartError}
            />
          )}
        </PopoverContent>
      </Popover>
    </div>
  );
}

/** True when the orchestrator needs to be seen: at once when it stops or fails, after a while when starting is slow. */
function useShown(state: OrchestratorState | null): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (state === null) return;
    if (state === 'running') {
      setShown(false);
      return;
    }
    if (state === 'starting') {
      const timer = setTimeout(() => setShown(true), SLOW_START_MS);
      return () => clearTimeout(timer);
    }
    setShown(true);
  }, [state]);
  return shown;
}

/** Every label sits in the same grid cell, so the trigger is always as wide as the widest one. */
function StackedLabel({ labels, current }: { labels: string[]; current: string }) {
  return (
    <span aria-hidden className="grid">
      {labels.map((l) => (
        <span key={l} className={cn('col-start-1 row-start-1', l !== current && 'invisible')}>
          {l}
        </span>
      ))}
    </span>
  );
}

type StatusDetailsProps = {
  status: Status;
  label: string;
  tone: StatusTone;
  open: boolean;
  canRestart: boolean;
  restart: () => void;
  restartError: string | null;
};

function StatusDetails({ status, label, tone, open, canRestart, restart, restartError }: StatusDetailsProps) {
  const now = useNow(open);
  const elapsed = formatDuration(now - status.since);
  const when =
    status.state === 'running'
      ? `for ${elapsed}`
      : status.state === 'stopped' || status.state === 'failed'
        ? `${elapsed} ago`
        : null;
  const info = status.info;

  return (
    <div className="select-text">
      <h2 className="text-body font-medium text-fg">Background service</h2>
      <p className="text-caption text-fg-tertiary">Runs your suites, schedules and chats.</p>

      <div className="mt-3 flex items-center gap-2 text-body">
        <StatusDot tone={tone} pulse={status.state === 'running'} />
        <span className="text-fg">{label}</span>
        {when && <span className="whitespace-nowrap text-fg-tertiary tabular-nums">{when}</span>}
      </div>
      {status.error && (
        <p className="mt-2 max-h-24 overflow-y-auto whitespace-pre-wrap text-caption text-fg-secondary [overflow-wrap:anywhere]">
          {status.error}
        </p>
      )}

      {/* Rows stay in place when the process isn't running, so nothing jumps during a restart. */}
      <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-1 border-t border-border pt-3 text-caption">
        <dt className="text-fg-tertiary">Process ID</dt>
        <dd className="text-fg tabular-nums">{info?.pid ?? '—'}</dd>
        <dt className="text-fg-tertiary">Node.js</dt>
        <dd className="text-fg tabular-nums [overflow-wrap:anywhere]">{info?.nodeVersion ?? '—'}</dd>
        <dt className="text-fg-tertiary">Version</dt>
        <dd className="text-fg tabular-nums [overflow-wrap:anywhere]">{info?.version ?? '—'}</dd>
      </dl>

      <div className="mt-3 border-t border-border pt-3">
        <Button size="sm" onClick={restart} disabled={!canRestart}>
          <RotateCw strokeWidth={1.75} />
          Restart
        </Button>
        {restartError && (
          <p className="mt-2 max-h-24 overflow-y-auto text-caption text-fg-secondary [overflow-wrap:anywhere]">
            Couldn't restart: {restartError}
          </p>
        )}
      </div>
    </div>
  );
}

/** The current time, refreshed every second while `enabled`. */
function useNow(enabled: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [enabled]);
  return now;
}
