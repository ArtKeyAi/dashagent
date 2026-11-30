import { RpcError, type InputValues, type SuiteDetail, type RunInfo } from '@dashagent/types';
import { Check, FolderOpen, Plus, Users, X } from 'lucide-react';
import { Checkbox } from 'radix-ui';
import { useId, useRef, useState } from 'react';
import {
  Button,
  cn,
  EmptyState,
  Field,
  formatCount,
  Input,
  Kbd,
  Label,
  LoadingButton,
  Notice,
  Switch,
  Textarea,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@dashagent/ui';
import { call, errorMessage } from '@/lib/data';
import { Term } from '@/components/term';
import { platform } from '@/lib/api';
import { gateKindLabel, taskExample, taskTitle } from './describe';
import { roleModelText } from '@/agents/models';
import { useAgentList, useModels } from '@/agents/use-models';

const DEFAULT_TURNS = 20;
const MAX_TURNS = 100;

type Pair = { id: number; key: string; value: string };

/**
 * An ad-hoc task (M5b D2): an instruction, the subagents it may use (all by default; none means the orchestrator works
 * alone), optional inputs and a turn limit. Start (Ctrl+Enter) calls `runs.task`; the run then shows in the Run tab like
 * any other. The task's title is the instruction's first line, so there's one box to fill, not two. "Skip approvals for
 * this run" (off by default, and off again after each start) approves the task's gates as they come; "Approve
 * everything", the stronger choice, turns it on too, and also allows the agents' permission prompts and script prompts.
 */
export function TaskTab({
  suite,
  active,
  onStarted,
  onRequirementsMissing,
}: {
  suite: SuiteDetail;
  /** The tab is showing: Ctrl+Enter starts the task. */
  active: boolean;
  onStarted: (run: RunInfo, fromKeyboard: boolean) => void;
  /** The task was refused because something the suite needs isn't connected: the panel opens Connect. */
  onRequirementsMissing?: () => void;
}) {
  const ids = useId();
  const agents = suite.agents;
  const [instruction, setInstruction] = useState('');
  const [picked, setPicked] = useState<Set<string>>(() => new Set(agents.map((agent) => agent.name)));
  const [pairs, setPairs] = useState<Pair[]>([]);
  const [turns, setTurns] = useState(String(DEFAULT_TURNS));
  const [showErrors, setShowErrors] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [skip, setSkip] = useState(false);
  const [all, setAll] = useState(false);
  const counter = useRef(0);
  const instructionRef = useRef<HTMLTextAreaElement>(null);
  const broken = suite.problems.length > 0;
  const { models } = useModels();
  const modelAgents = useAgentList();
  // The orchestrator does general work (M6b): named by the suite's picks, then yours, then Automatic's.
  const orchestrator = roleModelText('general', models, modelAgents, suite.settings);
  const runsOn = orchestrator.phrase;

  const limit = Number(turns);
  const errors = {
    instruction: instruction.trim() === '' ? 'Describe the task to start it.' : null,
    turns: !Number.isInteger(limit) || limit < 1 || limit > MAX_TURNS ? `Enter a whole number from 1 to ${MAX_TURNS}.` : null,
    pairs: pairErrors(pairs),
  };
  const invalid = Boolean(errors.instruction || errors.turns || Object.keys(errors.pairs).length > 0);
  const chosen = agents.filter((agent) => picked.has(agent.name)).map((agent) => agent.name);

  const start = async (fromKeyboard: boolean) => {
    if (starting || broken) return;
    if (invalid) {
      setShowErrors(true);
      if (errors.instruction) instructionRef.current?.focus();
      return;
    }
    setStarting(true);
    setError(null);
    try {
      const inputs: InputValues = Object.fromEntries(pairs.filter((pair) => pair.key.trim()).map((pair) => [pair.key.trim(), pair.value]));
      const run = await call('runs.task', {
        suiteId: suite.id,
        title: taskTitle(instruction),
        prompt: instruction.trim(),
        maxTurns: limit,
        // No subagents means the orchestrator works alone: the contract reads a missing list that way.
        ...(chosen.length > 0 ? { agents: chosen } : {}),
        ...(Object.keys(inputs).length > 0 ? { inputs } : {}),
        ...(skip ? { skipApproval: true } : {}),
        ...(all ? { approveAll: true } : {}),
      });
      setInstruction('');
      setPairs([]);
      setSkip(false);
      setAll(false);
      setShowErrors(false);
      onStarted(run, fromKeyboard);
    } catch (cause) {
      if (cause instanceof RpcError && cause.code === 'requirements_missing' && onRequirementsMissing) onRequirementsMissing();
      else setError(errorMessage(cause));
    } finally {
      setStarting(false);
    }
  };


  const toggle = (name: string, on: boolean) =>
    setPicked((current) => {
      const next = new Set(current);
      if (on) next.add(name);
      else next.delete(name);
      return next;
    });
  const policyOf = (name: string) => suite.declares.agentPolicies?.find((policy) => policy.agent === name && policy.gate);

  return (
    <section
      aria-label="New task"
      className="flex flex-col gap-6 px-4 pt-4 pb-8"
      // Ctrl+Enter starts the task from anywhere inside the tab, and only there: never from the chat's composer.
      onKeyDown={(event) => {
        if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.repeat || !active) return;
        event.preventDefault();
        void start(true);
      }}
    >
      <Field
        id={`${ids}-instruction`}
        label="Instruction"
        hint="Say what to do and what done looks like. Its first line becomes the task’s title."
        error={showErrors ? errors.instruction : null}
      >
        <Textarea
          ref={instructionRef}
          id={`${ids}-instruction`}
          rows={5}
          value={instruction}
          disabled={starting}
          invalid={showErrors && Boolean(errors.instruction)}
          placeholder={taskExample(suite) ?? undefined}
          aria-describedby={`${ids}-instruction-caption`}
          onChange={(event) => setInstruction(event.target.value)}
        />
      </Field>

      <div className="flex min-w-0 flex-col gap-1.5" role="group" aria-labelledby={`${ids}-agents`}>
        <div className="flex items-baseline justify-between gap-3">
          <Label id={`${ids}-agents`} asChild>
            <span>Subagents</span>
          </Label>
          {agents.length > 1 && (
            <span className="flex items-baseline gap-2 text-caption text-fg-tertiary tabular-nums">
              {formatCount(chosen.length)} of {formatCount(agents.length)}
              <button type="button" className="text-fg-secondary underline underline-offset-2 disabled:no-underline" disabled={chosen.length === agents.length} onClick={() => setPicked(new Set(agents.map((agent) => agent.name)))}>
                All
              </button>
              <button type="button" className="text-fg-secondary underline underline-offset-2 disabled:no-underline" disabled={chosen.length === 0} onClick={() => setPicked(new Set())}>
                None
              </button>
            </span>
          )}
        </div>
        {agents.length === 0 ? (
          <EmptyState
            icon={Users}
            title="No subagents yet"
            className="px-0 py-6"
            action={
              <Button size="sm" onClick={() => void call('files.open', { path: suite.folder }).catch(() => {})}>
                <FolderOpen strokeWidth={1.75} aria-hidden />
                Open folder
              </Button>
            }
          >
            Add agent files to agents/ in the suite’s folder, and a task can hand work to them. Until then, the{' '}
            <Term word="orchestrator">orchestrator</Term> works alone.
          </EmptyState>
        ) : (
          <>
            <p className="text-caption text-fg-tertiary">
              {chosen.length === 0 ? 'None ticked: the ' : 'The '}
              <Term word="orchestrator">orchestrator</Term>
              {chosen.length === 0 ? ' works alone.' : ' hands work to the ones you tick, through messages, and decides who goes next.'}
            </p>
            <ul className="mt-1 overflow-hidden rounded-md border border-border">
              {agents.map((agent) => {
                const on = picked.has(agent.name);
                const gate = policyOf(agent.name)?.gate;
                return (
                  <li key={agent.name} className="border-b border-border last:border-b-0">
                    <Checkbox.Root
                      checked={on}
                      disabled={starting}
                      onCheckedChange={(next) => toggle(agent.name, next === true)}
                      className="flex w-full min-w-0 items-start gap-3 px-3 py-2 text-left transition-colors duration-120 ease-out hover:bg-bg-muted disabled:text-fg-disabled"
                    >
                      <span className="min-w-0 flex-1">
                        <span className={cn('block text-body [overflow-wrap:anywhere]', on ? 'text-fg' : 'text-fg-secondary')}>{agent.name}</span>
                        {agent.description && (
                          <span className="line-clamp-2 text-caption text-fg-tertiary [overflow-wrap:anywhere]">{agent.description}</span>
                        )}
                        {gate && (
                          <span className="block text-caption text-fg-tertiary [overflow-wrap:anywhere]">
                            Asks you first: {gateKindLabel(gate.kind).toLowerCase()}
                          </span>
                        )}
                      </span>
                      <Check
                        className={cn('mt-0.5 size-4 shrink-0 text-fg transition-opacity duration-120 ease-out', !on && 'opacity-0')}
                        strokeWidth={1.75}
                        aria-hidden
                      />
                    </Checkbox.Root>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>

      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-3">
          <Label asChild>
            <span>Inputs</span>
          </Label>
          <span className="text-caption text-fg-tertiary">Optional</span>
        </div>
        {pairs.length === 0 ? (
          <p className="text-caption text-fg-tertiary">Values the task can use by name, such as a URL or a keyword.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {pairs.map((pair, index) => {
              const problem = showErrors ? errors.pairs[pair.id] : undefined;
              return (
                <li key={pair.id} className="appear flex min-w-0 flex-col gap-1">
                  <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] items-center gap-2">
                    <Input
                      aria-label={`Input ${index + 1} name`}
                      placeholder="Name"
                      value={pair.key}
                      invalid={Boolean(problem)}
                      disabled={starting}
                      onChange={(event) => setPairs(pairs.map((p) => (p.id === pair.id ? { ...p, key: event.target.value } : p)))}
                    />
                    <Input
                      aria-label={`Input ${index + 1} value`}
                      placeholder="Value"
                      value={pair.value}
                      disabled={starting}
                      onChange={(event) => setPairs(pairs.map((p) => (p.id === pair.id ? { ...p, value: event.target.value } : p)))}
                    />
                    <Button variant="ghost" size="sm" className="w-7 px-0" aria-label={`Remove input ${index + 1}`} onClick={() => setPairs(pairs.filter((p) => p.id !== pair.id))}>
                      <X strokeWidth={1.75} aria-hidden />
                    </Button>
                  </div>
                  {problem && (
                    <p className="text-caption text-fg">
                      <span aria-hidden className="mr-1.5 inline-block size-2 rounded-full bg-status-failed align-middle" />
                      {problem}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <div>
          <Button
            variant="ghost"
            size="sm"
            className="-ml-2"
            disabled={starting}
            onClick={() => setPairs([...pairs, { id: ++counter.current, key: '', value: '' }])}
          >
            <Plus strokeWidth={1.75} aria-hidden />
            Add input
          </Button>
        </div>
      </div>

      <Field
        id={`${ids}-turns`}
        label="Turn limit"
        hint={`Subagent turns before the task stops, at most ${MAX_TURNS}. Each message to a subagent is one turn.`}
        error={showErrors ? errors.turns : null}
      >
        <Input
          id={`${ids}-turns`}
          value={turns}
          inputMode="numeric"
          disabled={starting}
          invalid={showErrors && Boolean(errors.turns)}
          className="w-24 tabular-nums"
          aria-describedby={`${ids}-turns-caption`}
          onChange={(event) => setTurns(event.target.value)}
        />
      </Field>

      <div className="flex flex-col gap-3">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <label htmlFor={`${ids}-skip`} className="text-label text-fg">
              Skip approvals for this run
            </label>
            <p id={`${ids}-skip-hint`} className="text-caption text-fg-tertiary">
              Paying, publishing, sending and deleting go ahead without asking. Permission and script prompts still ask you.
            </p>
          </div>
          <Switch
            id={`${ids}-skip`}
            aria-describedby={`${ids}-skip-hint`}
            className="mt-0.5"
            checked={skip}
            disabled={starting}
            onCheckedChange={(next) => {
              setSkip(next);
              if (!next) setAll(false);
            }}
          />
        </div>
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <label htmlFor={`${ids}-all`} className="text-label text-fg">
              Approve everything
            </label>
            <p id={`${ids}-all-hint`} className="text-caption text-fg-tertiary">
              Skips approvals, and also allows every permission and script prompt, changed scripts included. Only questions wait.
            </p>
          </div>
          <Switch
            id={`${ids}-all`}
            aria-describedby={`${ids}-all-hint`}
            className="mt-0.5"
            checked={all}
            disabled={starting}
            onCheckedChange={(next) => {
              setAll(next);
              if (next) setSkip(true);
            }}
          />
        </div>
      </div>

      <div className="flex flex-col gap-3 border-t border-border pt-4">
        <div className="flex items-start justify-between gap-3">
          <p className="min-w-0 pt-0.5 text-caption text-fg-secondary [overflow-wrap:anywhere]">
            {broken
              ? 'This suite doesn’t load, so it can’t run a task. Fix the problems on the Run tab first.'
              : all
                ? `The orchestrator runs on ${runsOn}. Its gates and every permission and script prompt go ahead as they come, and history lists each one. Questions still wait for you.`
                : skip
                  ? `The orchestrator runs on ${runsOn}. Its gates are approved as they come, marked pre-approved by you in history; permission and script prompts still ask.`
                : `The orchestrator runs on ${runsOn}. Gates still wait for you, whoever asks for them.`}
          </p>
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="inline-flex shrink-0" tabIndex={broken ? 0 : undefined}>
                <LoadingButton variant="primary" loading={starting} disabled={broken} onClick={(event) => void start(event.detail === 0)}>
                  Start task
                </LoadingButton>
              </span>
            </TooltipTrigger>
            <TooltipContent side="bottom" align="end" className="flex items-center gap-2">
              Start the task <Kbd variant="inverse">{platform === 'darwin' ? '⌘' : 'Ctrl'}</Kbd>
              <Kbd variant="inverse">Enter</Kbd>
            </TooltipContent>
          </Tooltip>
        </div>
        {error && <Notice tone="failed">Couldn’t start the task: {error}</Notice>}
      </div>
    </section>
  );
}

/** A name for every value, and each name once. */
function pairErrors(pairs: Pair[]): Record<number, string> {
  const errors: Record<number, string> = {};
  const seen = new Set<string>();
  for (const pair of pairs) {
    const key = pair.key.trim();
    if (!key) {
      if (pair.value.trim()) errors[pair.id] = 'Name this value, or remove it.';
      continue;
    }
    if (seen.has(key)) errors[pair.id] = `“${key}” is already used. Give each input its own name.`;
    seen.add(key);
  }
  return errors;
}
