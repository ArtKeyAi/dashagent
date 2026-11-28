import type { DashboardPipeline, GateState, RunId, RunInfo, RunStep } from '@dashagent/types';
import { Button, cn, formatAgo, LoadingButton, Notice, Skeleton, Spinner } from '@dashagent/ui';
import { useState } from 'react';
import { resumeRun, stopRun } from '../../react/actions';
import { useNow, usePipeline, useRun, useRuns } from '../../react/hooks';
import { isActive } from '../../react/live';
import {
  agentNames,
  formatDuration,
  formatPrice,
  heldReason,
  isHeld,
  isRejected,
  kindLabels,
  runFullTitle,
  runMark,
  runTitle,
  stepMark,
  stepNeedsYou,
  usageParts,
} from '../format';
import { AlertIcon, BanIcon, CheckIcon, ClockIcon, PlayIcon, StopIcon } from '../icons';
import { StatusMark } from '../status-mark';
import { errorMessage } from './util';

/** The run Stages shows by default: the running one (pipeline runs first), then a held one, else the latest. */
export function currentRun(runs: readonly RunInfo[] | undefined): RunInfo | null {
  if (!runs || runs.length === 0) return null;
  const going = (run: RunInfo) => isActive(run) && !isHeld(run);
  return runs.find((run) => run.kind === 'pipeline' && going(run)) ?? runs.find(going) ?? runs.find(isActive) ?? runs[0]!;
}

/**
 * A run's steps, live: each step's status, what its agent is doing right now, its time and cost, and decided gates.
 * Coordinator runs grow a step at a time, with the coordinator's own line on top; tasks and scripts have one step.
 * With no `runId` it follows the current run, and before the first run it shows the pipeline's steps.
 */
export function Stages({ runId }: { runId?: RunId | null }) {
  const runs = useRuns();
  const pipeline = usePipeline();
  const id = runId === undefined ? (currentRun(runs.data)?.id ?? null) : runId;
  const live = useRun(id);

  // Keyed by run, so a new run's steps start fresh instead of cross-fading from the last run's.
  if (live.data) return <RunStages key={live.data.id} run={live.data} activity={live.activity} lead={live.lead} />;
  if (live.error || (id === null && runs.error)) {
    return (
      <Notice tone="failed" action={<Button size="sm" onClick={id ? live.refresh : runs.refresh}>Try again</Button>}>
        Couldn't load the run: {live.error ?? runs.error}
      </Notice>
    );
  }
  if (id === null && runs.data && pipeline.data) return <Plan pipeline={pipeline.data} />;
  return <StagesSkeleton />;
}

function StagesSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-2">
      <Skeleton className="h-5 w-24" />
      <Skeleton className="h-3.5 w-44" />
      <div className="mt-3 flex flex-col gap-3">
        {[0, 1, 2].map((row) => (
          <div key={row} className="flex items-center gap-2.5">
            <Skeleton className="size-3.5" />
            <Skeleton className="h-3.5 w-40" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Before the first run: the steps the pipeline will take (not the ones turned off), and which ones ask first. */
function Plan({ pipeline }: { pipeline: DashboardPipeline }) {
  const steps = pipeline.steps.filter((step) => step.enabled !== false);
  return (
    <div>
      <p className="text-body font-medium text-fg">Not run yet</p>
      <p className="text-caption text-fg-secondary">
        {pipeline.steps.length === 0
          ? 'A coordinator picks the steps as it goes. They show here once it starts.'
          : steps.length === 0
            ? 'Every step is turned off. Turn one on in the app to run the pipeline.'
            : 'Each step shows here live once you run the pipeline.'}
      </p>
      {steps.length > 0 && (
        <ol aria-label="Steps" className="mt-3 flex flex-col gap-0.5">
          {steps.map((step) => (
            <li key={step.id} className="flex min-w-0 gap-2.5 py-1.5">
              <StatusMark mark={{ tone: 'idle', label: 'Not run' }} className="mt-[3px]" />
              <div className="min-w-0 flex-1">
                <p className="line-clamp-2 text-body text-fg-secondary [overflow-wrap:anywhere]">{step.title}</p>
                {step.gate && (
                  <p className="text-caption text-fg-tertiary [overflow-wrap:anywhere]">
                    Asks for your approval first{step.gate.cost ? ` · ${formatPrice(step.gate.cost)}` : ''}
                  </p>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function RunStages({ run, activity, lead }: { run: RunInfo; activity: Readonly<Record<string, string>>; lead: string | null }) {
  const active = isActive(run);
  // Held for the agent's plan limit: still going (Stop ends it), but nothing works until the reset.
  const held = isHeld(run);
  const now = useNow(active);
  const [busy, setBusy] = useState<'stop' | 'resume' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mark = runMark(run);
  const cost = usageParts(run.usage)[1];
  const elapsed = (run.endedAt ?? now) - run.startedAt;
  const rejected = isRejected(run);
  // Gates that belong to no listed step (a coordinator's own approvals) still show once decided.
  const orphanGates = run.gates.filter((gate) => gate.state !== 'pending' && !run.steps.some((step) => step.id === gate.stepId));

  const act = async (action: 'stop' | 'resume') => {
    setBusy(action);
    setError(null);
    try {
      await (action === 'stop' ? stopRun({ runId: run.id }) : resumeRun({ runId: run.id }));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section aria-label={runTitle(run)} className="min-w-0">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="line-clamp-2 text-body font-medium text-fg [overflow-wrap:anywhere]" title={runFullTitle(run)}>
            {runTitle(run)}
          </h3>
          <p className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-1.5 text-caption text-fg-secondary tabular-nums">
            <StatusMark mark={mark} className="mr-0.5" />
            <span className="text-fg">{mark.label}</span>
            <span aria-hidden>·</span>
            <span>{formatDuration(elapsed)}</span>
            {cost && (
              <>
                <span aria-hidden>·</span>
                <span>{cost}</span>
              </>
            )}
          </p>
          <p className="mt-0.5 truncate text-caption text-fg-tertiary">
            {run.kind === 'pipeline' ? agentNames[run.agentId] : `${kindLabels[run.kind]}${run.kind === 'task' ? ` · ${agentNames[run.agentId]}` : ''}`} · Started{' '}
            {formatAgo(run.startedAt, now)}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {active && (
            <LoadingButton size="sm" loading={busy === 'stop'} disabled={busy === 'resume'} onClick={() => void act('stop')}>
              <StopIcon aria-hidden />
              Stop
            </LoadingButton>
          )}
          {run.canResume && !active && (
            <LoadingButton size="sm" loading={busy === 'resume'} disabled={busy === 'stop'} onClick={() => void act('resume')}>
              <PlayIcon aria-hidden />
              {run.status === 'failed' ? 'Try again' : 'Resume'}
            </LoadingButton>
          )}
        </div>
      </header>

      {error && (
        <Notice tone="failed" className="mt-3">
          {error}
        </Notice>
      )}
      {run.error && (
        // Neutral even on a failed run: the run's dot and the failed step's dot already carry the red. A rejected
        // gate is a decision, so it reads as one.
        <Notice icon={rejected ? BanIcon : AlertIcon} className="mt-3">
          {run.error}
        </Notice>
      )}

      {held && (
        // Idle grey, never amber: nothing waits for you, and it continues by itself.
        <Notice icon={ClockIcon} className="mt-3">
          <span className="text-fg">{heldReason(run.held)}</span> It continues by itself when the limit resets. Stop ends it as usual.
        </Notice>
      )}

      {lead && active && !held && (
        <p className="mt-3 flex min-w-0 items-center gap-2 text-caption text-fg-secondary">
          <Spinner className="text-fg-tertiary" />
          <span className="shrink-0 text-fg">Coordinator</span>
          <span className="min-w-0 truncate" title={lead}>
            {lead}
          </span>
        </p>
      )}

      {run.steps.length > 0 ? (
        <ol aria-label="Steps" className="mt-3 flex flex-col gap-0.5">
          {run.steps.map((step) => (
            <StepRow key={step.id} step={step} run={run} activity={activity[step.id]} now={now} />
          ))}
        </ol>
      ) : (
        <p className="mt-3 flex items-center gap-2 text-caption text-fg-tertiary">
          {held ? (
            'No step has started yet.'
          ) : active ? (
            <>
              <Spinner />
              {run.runner === 'coordinator' ? 'The coordinator is planning the first step' : 'Starting'}
            </>
          ) : (
            'No steps ran.'
          )}
        </p>
      )}

      {orphanGates.length > 0 && (
        <div className="mt-2 flex flex-col gap-1">
          {orphanGates.map((gate) => (
            <DecidedGate key={gate.stepId} gate={gate} now={now} />
          ))}
        </div>
      )}
    </section>
  );
}

function stepDetail(step: RunStep, run: RunInfo, activity: string | undefined): { text: string; tone: string } | null {
  if (step.status === 'failed' && step.error) return { text: step.error, tone: 'text-fg-secondary' };
  if (step.status === 'waiting') {
    if (stepNeedsYou(step, run)) {
      const gate = run.gates.some((g) => g.stepId === step.id && g.state === 'pending');
      const request = run.requests.find((r) => r.stepId === step.id);
      const text = gate ? 'Waiting for your approval' : request?.type === 'permission' ? 'Waiting for your permission' : 'Waiting for your answer';
      return { text, tone: 'text-fg-secondary' };
    }
    if (step.waitingFor) return { text: `Waiting for ${step.waitingFor}`, tone: 'text-fg-tertiary' };
    return { text: 'Waiting', tone: 'text-fg-tertiary' };
  }
  if (step.status === 'running') return { text: isHeld(run) ? 'Runs again when the limit resets' : (activity ?? 'Working'), tone: 'text-fg-tertiary' };
  if (step.status === 'stopped') return { text: 'Stopped', tone: 'text-fg-tertiary' };
  if (step.status === 'done' && step.summary) return { text: step.summary, tone: 'text-fg-secondary' };
  return null;
}

function StepRow({ step, run, activity, now }: { step: RunStep; run: RunInfo; activity: string | undefined; now: number }) {
  const mark = stepMark(step, run);
  const decided = run.gates.find((gate) => gate.stepId === step.id && gate.state !== 'pending');
  const working = step.status === 'running' && !isHeld(run);
  const parts = working && step.startedAt !== null ? [formatDuration(now - step.startedAt)] : usageParts(step.usage);
  const detail = stepDetail(step, run, activity);

  return (
    <li className="flex min-w-0 gap-2.5 py-1.5">
      <StatusMark mark={mark} className="mt-[3px]" />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-baseline justify-between gap-3">
          <span
            className={cn('line-clamp-2 min-w-0 text-body [overflow-wrap:anywhere]', step.status === 'pending' ? 'text-fg-secondary' : 'text-fg')}
            title={step.title}
          >
            {step.title}
          </span>
          {parts.length > 0 && <span className="shrink-0 text-caption whitespace-nowrap text-fg-tertiary tabular-nums">{parts.join(' · ')}</span>}
        </div>
        <span className="sr-only">{mark.label}</span>
        {detail && (
          <p
            className={cn('min-w-0 text-caption [overflow-wrap:anywhere]', detail.tone, working ? 'line-clamp-1' : 'line-clamp-3')}
            title={detail.text.length > 80 ? detail.text : undefined}
          >
            {detail.text}
          </p>
        )}
        {decided && (
          <div className="mt-0.5">
            <DecidedGate gate={decided} now={now} />
          </div>
        )}
      </div>
    </li>
  );
}

/** A gate already answered, folded to one line under its step. */
export function DecidedGate({ gate, now }: { gate: GateState; now: number }) {
  const approved = gate.state === 'approved';
  const Icon = approved ? CheckIcon : BanIcon;
  return (
    <p className="flex min-w-0 items-start gap-1.5 text-caption text-fg-secondary">
      <Icon className="mt-px size-3.5 shrink-0 text-fg-tertiary" aria-hidden />
      <span className="min-w-0 [overflow-wrap:anywhere]">
        <span className="text-fg">{approved ? 'Approved' : 'Rejected'}</span>
        {gate.spec.label && ` · ${gate.spec.label}`}
        {gate.spec.cost && ` · ${formatPrice(gate.spec.cost)}`}
        {gate.decidedAt !== null && ` · ${formatAgo(Math.min(gate.decidedAt, now), now)}`}
        {gate.byDashboard && ' · from the dashboard'}
        {gate.comment && <span className="text-fg-tertiary"> · “{gate.comment}”</span>}
      </span>
    </p>
  );
}
