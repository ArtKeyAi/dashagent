import type { AgentEvent, RunId, RunInfo } from '@dashagent/types';
import { CircleMinus, Hand, MessageCircleQuestion } from 'lucide-react';
import { useEffect, useLayoutEffect, useState } from 'react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Spinner, StatusDot, useInstant } from '@dashagent/ui';
import { applyEvent, emptyLog, type SessionLog } from '@/agents/session-log';
import { TranscriptItem, type RequestItem } from '@/components/transcript';
import { call, errorMessage, listen } from '@/lib/data';
import { runMarkOf, stepMark } from '@/suites/describe';
import { StatusMark } from '@/suites/status-mark';

/** The run's coordinator, as `runs.transcript` and `runs.event` name it. */
export const ORCHESTRATOR = 'orchestrator';

/** The agents of a run whose messages can be read: its orchestrator, then each step. An action's run has no orchestrator. */
export function runAgents(run: RunInfo): Array<{ id: string; title: string }> {
  // A subagent's step is named by the agent ("researcher"); its title is the agent's description.
  const steps = run.steps.map((step) => ({ id: step.id, title: run.kind === 'action' ? step.title : step.id }));
  return run.kind === 'action' ? steps : [{ id: ORCHESTRATOR, title: 'Orchestrator' }, ...steps];
}

/**
 * The agent to show when none was picked: the one asked for when the run has it, else the one waiting on a card, the
 * one running, the last one that ran, or the orchestrator.
 */
export function defaultAgent(run: RunInfo, wanted: string | null): string {
  const ids = runAgents(run).map((agent) => agent.id);
  const has = (id: string | null | undefined): id is string => !!id && ids.includes(id);
  if (has(wanted)) return wanted;
  const asking = run.requests[0]?.stepId;
  if (has(asking)) return asking;
  const running = run.steps.findLast((step) => step.status === 'running')?.id;
  if (has(running)) return running;
  const ran = run.steps.findLast((step) => step.startedAt !== null)?.id;
  if (has(ran) && !has(ORCHESTRATOR)) return ran;
  return has(ORCHESTRATOR) ? ORCHESTRATOR : (ids[0] ?? ORCHESTRATOR);
}

interface Transcript {
  log: SessionLog;
  loaded: boolean;
  truncated: boolean;
  /** `runs.transcript` failed: only what streams from now on shows. */
  error: string | null;
}

const blank: Transcript = { log: emptyLog, loaded: false, truncated: false, error: null };

/**
 * Folds one event. The run answers requests outside the agent's events, so the log never learns they were answered:
 * an agent's exit would mark them all withdrawn. Only `requestCancelled` withdraws one here.
 */
const fold = (log: SessionLog, event: AgentEvent): SessionLog => (event.type === 'exit' ? log : applyEvent(log, event));

/**
 * One agent's messages in a run: what it said so far (`runs.transcript`), then what it streams (`runs.event`).
 * It listens before it asks, and drops what streamed before the answer: the orchestrator reads the transcript at once
 * when asked, over the same ordered channel as its events, so those are already in it.
 */
function useTranscript(runId: RunId, stepId: string): Transcript {
  const [transcript, setTranscript] = useState<Transcript>(blank);
  useEffect(() => {
    let cancelled = false;
    let answered = false;
    let early: AgentEvent[] = [];
    setTranscript(blank);
    const stop = listen((event) => {
      if (event.name !== 'runs.event' || event.payload.runId !== runId) return;
      const update = event.payload.event;
      if (update.type !== 'agent' || update.stepId !== stepId) return;
      if (!answered) {
        early.push(update.event);
        return;
      }
      setTranscript((current) => ({ ...current, log: fold(current.log, update.event) }));
    });
    call('runs.transcript', { runId, stepId }).then(
      ({ events, truncated }) => {
        if (cancelled) return;
        answered = true;
        early = [];
        setTranscript({ log: events.reduce(fold, emptyLog), loaded: true, truncated, error: null });
      },
      (cause: unknown) => {
        if (cancelled) return;
        answered = true;
        // Nothing to de-duplicate against: keep what streamed while asking.
        setTranscript({ log: early.reduce(fold, emptyLog), loaded: true, truncated: false, error: errorMessage(cause) });
        early = [];
      },
    );
    return () => {
      cancelled = true;
      stop();
    };
  }, [runId, stepId]);
  return transcript;
}

/**
 * The live transcript of one of a run's agents, with a switch between its agents. Permission and question cards are
 * answered in the run's card above, so here they're one line each with their state.
 */
export function RunTranscript({
  run,
  stepId,
  onPick,
  onChange,
}: {
  run: RunInfo;
  stepId: string;
  onPick: (stepId: string) => void;
  /** After the transcript changed, so the scroller can follow it. */
  onChange?: () => void;
}) {
  const transcript = useTranscript(run.id, stepId);
  const { log, loaded, truncated, error } = transcript;
  const agents = runAgents(run);
  const step = run.steps.find((s) => s.id === stepId) ?? null;
  const select = useInstant();

  useLayoutEffect(() => onChange?.(), [transcript, onChange]);

  // The orchestrator works while the run does; while the run waits for you, so does it.
  const status = step ? step.status : run.status === 'running' ? 'running' : 'done';
  const asking = run.requests.some((request) => request.stepId === stepId);
  const working = status === 'running' && !asking && loaded;
  const empty = loaded && log.items.length === 0;
  // A tool still marked running when its agent has ended (stopped mid-call) doesn't spin on.
  const ended = step ? step.status === 'done' || step.status === 'failed' || step.status === 'stopped' : run.endedAt !== null;

  return (
    <section aria-label="Transcript" className="min-w-0">
      <div className="sticky top-0 z-10 flex h-11 items-center gap-3 border-y border-border bg-bg pr-3 pl-4">
        <h3 className="shrink-0 text-label text-fg">Transcript</h3>
        <Select value={stepId} onValueChange={onPick}>
          <SelectTrigger aria-label="Agent" className="h-7 min-w-0 flex-1" {...select.trigger}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end" instant={select.instant} {...select.content}>
            {agents.map((agent) => {
              const ofStep = run.steps.find((s) => s.id === agent.id);
              const mark = ofStep ? stepMark(ofStep, run) : runMarkOf(run);
              return (
                <SelectItem key={agent.id} value={agent.id}>
                  <span className="flex min-w-0 items-center gap-2">
                    <StatusMark mark={mark} />
                    <span className="min-w-0 truncate">{agent.title}</span>
                  </span>
                </SelectItem>
              );
            })}
          </SelectContent>
        </Select>
      </div>

      <div className="flex min-w-0 flex-col gap-3 px-4 pt-4 pb-6 select-text" aria-busy={!loaded}>
        {truncated && <p className="text-caption text-fg-tertiary">Earlier messages aren’t shown.</p>}
        {error && (
          <p className="text-caption text-fg-tertiary [overflow-wrap:anywhere]" title={error}>
            Earlier messages couldn’t be read. New ones show here as they come.
          </p>
        )}
        {log.items.map((item) => (
          <TranscriptItem
            key={item.key}
            item={ended && item.kind === 'tool' && item.status === 'running' ? { ...item, status: 'ended' } : item}
            renderRequest={(request) => <RequestLine request={request} run={run} />}
          />
        ))}
        {working && (
          <p className="flex items-center gap-2 text-caption text-fg-tertiary">
            <Spinner />
            Working
          </p>
        )}
        {empty && !working && !error && <p className="text-caption text-fg-tertiary">{emptyText(run, step)}</p>}
        {!loaded && (
          <p className="flex items-center gap-2 text-caption text-fg-tertiary">
            <Spinner />
            Reading the transcript
          </p>
        )}
      </div>
    </section>
  );
}

function emptyText(run: RunInfo, step: RunInfo['steps'][number] | null): string {
  if (!step) return run.status === 'running' || run.status === 'waiting' ? 'The orchestrator hasn’t said anything yet.' : 'No messages were kept for the orchestrator.';
  if (step.status === 'pending') return 'This agent hasn’t started yet.';
  if (step.status === 'waiting' && step.startedAt === null) {
    const gated = run.gates.some((gate) => gate.stepId === step.id && gate.state === 'pending');
    return gated ? 'This agent starts once you approve it above.' : 'This agent hasn’t started yet.';
  }
  return 'No messages were kept for this agent.';
}

/** A permission or question the agent asked: one line, with the waiting dot while it's still open in the run. */
function RequestLine({ request, run }: { request: RequestItem; run: RunInfo }) {
  const open = run.requests.some((r) => r.requestId === request.requestId);
  const Icon = request.kind === 'permission' ? Hand : MessageCircleQuestion;
  const text =
    request.kind === 'permission'
      ? `Asked to ${lowerFirst(request.request.title)}`
      : `Asked ${request.questions.length === 1 ? `“${request.questions[0]!.question}”` : `${request.questions.length} questions`}`;
  const state = open ? 'Waiting for you' : request.state === 'cancelled' ? 'Withdrawn' : 'Answered';
  return (
    <div className="flex min-w-0 items-start gap-2 text-caption text-fg-secondary">
      <Icon className="mt-0.5 size-3.5 shrink-0 text-fg-tertiary" strokeWidth={1.75} aria-hidden />
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{text}</span>
      <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap">
        {open ? <StatusDot tone="waiting" /> : request.state === 'cancelled' && <CircleMinus className="size-3.5 text-fg-tertiary" strokeWidth={1.75} aria-hidden />}
        {state}
      </span>
    </div>
  );
}

const lowerFirst = (text: string) => (text ? text[0]!.toLowerCase() + text.slice(1) : text);
