import type { RunId, RunInfo, Tier } from '@dashagent/types';
import { Button, cn, Field, Input, Kbd, Label, LoadingButton, Notice, Skeleton, Textarea } from '@dashagent/ui';
import { useEffect, useId, useState, type KeyboardEvent } from 'react';
import { runTask } from '../../react/actions';
import { usePipeline } from '../../react/hooks';
import { CheckIcon, PlayIcon } from '../icons';
import { MessageThread } from './message-thread';
import { Started } from './task-button';
import { errorMessage, modKey } from './util';

const DEFAULT_TURNS = 20;
const MAX_TURNS = 100;

/** A task's name in History: its instruction's first line, cut short. */
function titleOf(instruction: string): string {
  const line = instruction.trim().split('\n')[0]!.trim();
  return line.length > 80 ? `${line.slice(0, 79).trimEnd()}…` : line;
}

const optionClass =
  'flex w-full min-w-0 items-start gap-3 rounded-sm border border-border px-3 py-2 text-left transition-colors duration-120 ease-out hover:bg-bg-muted disabled:text-fg-disabled aria-checked:border-border-strong aria-checked:bg-bg-emphasis';

/**
 * An ad-hoc task (M5b): what should be done, the subagents it may use (the pipeline's, from every workflow; `agents`
 * are ticked to start with), a limit on subagent turns, and Start (Ctrl+Enter). An orchestrator agent runs it,
 * handing work to the subagents by message; the messages show under the form once it starts.
 */
export function NewTask({
  agents: preselected = [],
  maxTurns = DEFAULT_TURNS,
  tier,
  placeholder = 'Write a post about cold brew, have it edited, then pitch it to two backlinks.',
  onStarted,
}: {
  /** Subagents ticked to start with. */
  agents?: string[];
  /** The turn limit to start with (20 by default, at most 100). */
  maxTurns?: number;
  tier?: Tier;
  placeholder?: string;
  onStarted?: (run: RunInfo) => void;
}) {
  const pipeline = usePipeline().data;
  const ids = useId();
  const [instruction, setInstruction] = useState('');
  const [chosen, setChosen] = useState<string[] | null>(null);
  const [turns, setTurns] = useState(String(maxTurns));
  const [starting, setStarting] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [runId, setRunId] = useState<RunId | null>(null);

  const available = pipeline?.agents ?? [];
  // Preselected names the pipeline doesn't have are dropped, so a stale name can't refuse the task.
  const picked = chosen ?? preselected.filter((name) => available.some((agent) => agent.name === name));
  useEffect(() => setChosen(null), [preselected.join('|')]);

  const turnCount = Number(turns);
  const turnsProblem = !Number.isInteger(turnCount) || turnCount < 1 || turnCount > MAX_TURNS ? `Enter a whole number from 1 to ${MAX_TURNS}.` : null;
  const instructionProblem = instruction.trim() === '' ? 'Say what should be done.' : null;

  const toggle = (name: string) => setChosen(picked.includes(name) ? picked.filter((item) => item !== name) : [...picked, name]);

  const start = async () => {
    if (starting || !pipeline) return;
    if (instructionProblem || turnsProblem) {
      setShowErrors(true);
      return;
    }
    setStarting(true);
    setError(null);
    try {
      const run = await runTask({
        title: titleOf(instruction),
        prompt: instruction.trim(),
        ...(picked.length > 0 ? { agents: picked, maxTurns: turnCount } : {}),
        ...(tier ? { tier } : {}),
      });
      setRunId(run.id);
      setShowErrors(false);
      onStarted?.(run);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setStarting(false);
    }
  };

  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void start();
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-6" onKeyDown={onKey}>
      <div className="flex max-w-[640px] min-w-0 flex-col gap-5">
        <Field id={`${ids}-instruction`} label="What should be done" error={showErrors ? instructionProblem : null}>
          <Textarea
            id={`${ids}-instruction`}
            value={instruction}
            rows={4}
            maxLength={20_000}
            disabled={starting}
            placeholder={placeholder}
            invalid={showErrors && Boolean(instructionProblem)}
            aria-required
            onChange={(event) => setInstruction(event.target.value)}
          />
        </Field>

        <div role="group" aria-labelledby={`${ids}-agents`} className="min-w-0">
          <div className="mb-2 flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <Label id={`${ids}-agents`}>Subagents it may use</Label>
            {available.length > 1 && (
              <span className="flex items-center gap-1">
                <Button variant="ghost" size="sm" disabled={starting} onClick={() => setChosen(available.map((agent) => agent.name))}>
                  All
                </Button>
                <Button variant="ghost" size="sm" disabled={starting} onClick={() => setChosen([])}>
                  None
                </Button>
              </span>
            )}
          </div>
          {!pipeline ? (
            <div aria-hidden className="grid grid-cols-1 gap-1.5 md:grid-cols-2">
              <Skeleton className="h-10" />
              <Skeleton className="h-10" />
            </div>
          ) : available.length === 0 ? (
            <p className="text-body text-fg-secondary">This pipeline has no subagents, so the agent works on its own.</p>
          ) : (
            <div className="grid grid-cols-1 gap-1.5 md:grid-cols-2">
              {available.map((agent) => {
                const checked = picked.includes(agent.name);
                return (
                  <button key={agent.name} type="button" role="checkbox" aria-checked={checked} disabled={starting} className={optionClass} onClick={() => toggle(agent.name)}>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-body font-medium text-fg" title={agent.name}>
                        {agent.name}
                      </span>
                      {agent.description && (
                        <span className="line-clamp-2 text-caption text-fg-secondary [overflow-wrap:anywhere]" title={agent.description}>
                          {agent.description}
                        </span>
                      )}
                    </span>
                    <CheckIcon aria-hidden className={cn('mt-0.5 size-4 shrink-0 text-fg transition-opacity duration-120 ease-out', !checked && 'opacity-0')} />
                  </button>
                );
              })}
            </div>
          )}
          {available.length > 0 && (
            <p className="mt-2 text-caption text-fg-tertiary tabular-nums">
              {picked.length === 0 ? 'None ticked: the agent works on its own.' : `${picked.length} of ${available.length} ticked. The orchestrator hands them work by message.`}
            </p>
          )}
        </div>

        <Field
          id={`${ids}-turns`}
          label="Turn limit"
          hint={picked.length > 0 ? `Subagent turns at most, 1 to ${MAX_TURNS}.` : 'Applies once subagents are ticked.'}
          error={showErrors && picked.length > 0 ? turnsProblem : null}
        >
          <Input
            id={`${ids}-turns`}
            value={turns}
            inputMode="numeric"
            className="w-24 tabular-nums"
            disabled={starting || picked.length === 0}
            invalid={showErrors && picked.length > 0 && Boolean(turnsProblem)}
            onChange={(event) => setTurns(event.target.value)}
          />
        </Field>

        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
          <LoadingButton variant="primary" loading={starting} disabled={!pipeline || pipeline.needsSetup} onClick={() => void start()}>
            <PlayIcon aria-hidden />
            Start task
          </LoadingButton>
          <span className="text-caption text-fg-tertiary">
            <Kbd>{modKey}</Kbd> <Kbd>Enter</Kbd>
          </span>
          {runId && <Started runId={runId} />}
        </div>
        {pipeline?.needsSetup && <Notice>Finish the pipeline’s setup to start tasks.</Notice>}
        {error && <Notice tone="failed">Couldn't start the task: {error}</Notice>}
      </div>

      {runId && (
        <section className="appear min-w-0" aria-label="The task's messages">
          <h3 className="mb-1 text-title-sm text-fg">Messages</h3>
          <MessageThread runId={runId} />
        </section>
      )}
    </div>
  );
}
