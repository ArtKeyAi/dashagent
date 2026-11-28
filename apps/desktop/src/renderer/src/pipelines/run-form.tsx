import { DEFAULT_WORKFLOW, RpcError, type PipelineDetail, type RunInfo, type StepEstimate, type WorkflowInfo } from '@dashagent/types';
import { ChevronRight, Play } from 'lucide-react';
import { ScheduleForm, type ScheduleDraft } from '@/schedules/schedule-form';
import { useEffect, useId, useRef, useState } from 'react';
import { Button, formatCount, Kbd, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Switch, useInstant } from '@dashagent/ui';
import { Notice } from '@dashagent/ui';
import { LoadingButton } from '@dashagent/ui';
import { Tooltip, TooltipContent, TooltipTrigger } from '@dashagent/ui';
import { call, errorMessage } from '@/lib/data';
import { useHotkey } from '@/lib/use-hotkey';
import { cn } from '@dashagent/ui';
import { describeRunEstimate, formatPrice } from './describe';
import { InputsForm } from './inputs-form';
import { summarize, toValues, validate, type Draft } from './inputs';
import { Chips } from './run-details';

const PRICES_SHOWN = 3;

/**
 * The panel's primary action: the workflow (when the pipeline has more than one), its inputs (folded to one line once
 * the pipeline has run), what the next run should cost, and Run (R). Runs may overlap (M5b D12): while one is going,
 * Run stays available but turns secondary, so a waiting gate's Approve is the one primary, and its tooltip says that
 * overlapping runs can't be undone. R only starts a run when none is going, so a stray key never overlaps one.
 * "Skip approvals for this run" (off by default, and off again after each start) approves the run's gates as they come.
 * "Approve everything" turns it on too, and also answers the agents' permission prompts and script prompts.
 */
export function RunForm({
  pipeline,
  workflow,
  onWorkflow,
  draft,
  onDraft,
  expanded,
  onExpanded,
  activeRun,
  estimates,
  onStarted,
  onShow,
  runRequest = null,
  onRunHandled,
  onRequirementsMissing,
}: {
  pipeline: PipelineDetail;
  /** The chosen workflow, or null for a pipeline without workflows. */
  workflow: WorkflowInfo | null;
  onWorkflow: (id: string, fromKeyboard: boolean) => void;
  draft: Draft;
  onDraft: (draft: Draft) => void;
  expanded: boolean;
  onExpanded: (expanded: boolean) => void;
  activeRun: RunInfo | null;
  estimates: StepEstimate[] | null;
  onStarted: (run: RunInfo, fromKeyboard: boolean) => void;
  /** Brings the Run tab forward, for R pressed on another tab. */
  onShow: () => void;
  /** A run asked for from Connect: started here, through the inputs, then reported handled. */
  runRequest?: { fromKeyboard: boolean } | null;
  onRunHandled?: () => void;
  /** The orchestrator refused the run because something it needs isn't connected: the panel opens Connect. */
  onRequirementsMissing?: () => void;
}) {
  const [starting, setStarting] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [skip, setSkip] = useState(false);
  const [all, setAll] = useState(false);
  const skipId = useId();
  const allId = useId();
  const [scheduling, setScheduling] = useState<{ draft: ScheduleDraft; instant: boolean } | null>(null);
  // After a workflow switch by pointer, its inputs fade in; from the keyboard they swap at once. Nothing fades on mount.
  const [swap, setSwap] = useState<'none' | 'fade' | 'instant'>('none');
  const form = useRef<HTMLDivElement>(null);
  const fields = workflow?.inputs ?? pipeline.inputs;
  const errors = validate(fields, draft);
  const busy = activeRun !== null;
  const workflows = pipeline.workflows ?? [];
  const named = workflow !== null && workflow.id !== DEFAULT_WORKFLOW;

  /** Shows what to fix in the inputs; true when they're fine. */
  const inputsReady = () => {
    if (Object.keys(errors).length === 0) return true;
    setShowErrors(true);
    onExpanded(true);
    // Focus the first field to fix once the form has opened.
    requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
    return false;
  };

  /** The schedule form, for the chosen workflow and the inputs as they are now (M6). */
  const schedule = (fromKeyboard: boolean) => {
    if (!inputsReady()) return;
    setScheduling({
      draft: { kind: 'new', pipelineId: pipeline.id, workflow: workflow?.id ?? DEFAULT_WORKFLOW, inputs: toValues(fields, draft) },
      instant: fromKeyboard,
    });
  };

  const start = async (fromKeyboard: boolean) => {
    if (starting) return;
    if (!inputsReady()) return;
    setStarting(true);
    setError(null);
    try {
      const run = await call('runs.start', {
        pipelineId: pipeline.id,
        inputs: toValues(fields, draft),
        ...(named ? { workflow: workflow.id } : {}),
        ...(skip ? { skipApproval: true } : {}),
        ...(all ? { approveAll: true } : {}),
      });
      setShowErrors(false);
      setSkip(false);
      setAll(false);
      onExpanded(false);
      onStarted(run, fromKeyboard);
    } catch (cause) {
      // Nothing started and nothing was spent: Connect opens at the first missing row instead of an error here.
      if (cause instanceof RpcError && cause.code === 'requirements_missing' && onRequirementsMissing) onRequirementsMissing();
      else setError(errorMessage(cause));
    } finally {
      setStarting(false);
    }
  };

  // A request starts one run, even when React runs the effect twice (StrictMode in development).
  const handled = useRef<object | null>(null);
  useEffect(() => {
    if (!runRequest || handled.current === runRequest) return;
    handled.current = runRequest;
    onRunHandled?.();
    void start(runRequest.fromKeyboard);
  }, [runRequest]);

  useHotkey(
    'r',
    () => {
      onShow();
      void start(true);
    },
    { enabled: !busy && !starting },
  );
  useHotkey(
    's',
    () => {
      onShow();
      schedule(true);
    },
    { enabled: scheduling === null },
  );

  // The estimate covers the default workflow's steps (`runs.estimate` takes no workflow yet). A named workflow lists
  // its declared prices from its steps' gates, without an agent-usage figure.
  const free = workflow?.kind === 'free';
  const steps = named ? workflow.steps : pipeline.steps;
  const estimate =
    free || (steps.length === 0 && !named)
      ? { figure: null, basis: 'No estimate yet: the orchestrator picks the subagents as it goes.' }
      : named
        ? { figure: null, basis: 'No estimate yet for this workflow.' }
        : estimates === null
          ? { figure: null, basis: 'Estimating the cost' }
          : describeRunEstimate(estimates);
  const prices = named
    ? steps.flatMap((step) => (step.gate?.cost ? [{ id: step.id, label: step.gate.label ?? step.title, price: formatPrice(step.gate.cost) }] : []))
    : (estimates ?? []).flatMap((item) => {
        const step = pipeline.steps.find((s) => s.id === item.stepId);
        return item.price && step ? [{ id: item.stepId, label: step.gate?.label ?? step.title, price: formatPrice(item.price) }] : [];
      });

  return (
    <section aria-label="New run" className="flex flex-col gap-3">
      {workflows.length > 1 && workflow && (
        <WorkflowPicker
          workflows={workflows}
          workflow={workflow}
          disabled={starting}
          onChange={(id, fromKeyboard) => {
            setSwap(fromKeyboard ? 'instant' : 'fade');
            setShowErrors(false);
            onWorkflow(id, fromKeyboard);
          }}
        />
      )}

      {fields.length > 0 && (
        <div
          ref={form}
          key={workflow?.id ?? ''}
          className={cn(swap === 'fade' && 'transition-opacity duration-180 ease-out starting:opacity-0 motion-reduce:duration-120')}
        >
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => onExpanded(!expanded)}
            className="-mx-2 flex h-8 w-[calc(100%+16px)] min-w-0 items-center gap-2 rounded-sm px-2 text-left transition-colors duration-120 ease-out hover:bg-bg-muted"
          >
            <ChevronRight
              className={cn('size-4 shrink-0 text-fg-tertiary transition-transform duration-180 ease-out motion-reduce:transition-none', expanded && 'rotate-90')}
              strokeWidth={1.75}
              aria-hidden
            />
            <span className="shrink-0 text-label text-fg">Inputs</span>
            {!expanded && <span className="min-w-0 truncate text-caption text-fg-secondary">{summarize(fields, draft)}</span>}
          </button>
          {expanded && (
            <div className="appear mt-2 pb-1">
              <InputsForm
                fields={fields}
                draft={draft}
                errors={showErrors ? errors : {}}
                disabled={starting}
                onChange={(id, value) => onDraft({ ...draft, [id]: value })}
              />
            </div>
          )}
        </div>
      )}

      <div className="flex flex-col gap-3">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <label htmlFor={skipId} className="text-label text-fg">
              Skip approvals for this run
            </label>
            <p id={`${skipId}-hint`} className="text-caption text-fg-tertiary">
              Gated actions, such as publishing and sending, go ahead without asking you.
            </p>
          </div>
          <Switch
            id={skipId}
            aria-describedby={`${skipId}-hint`}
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
            <label htmlFor={allId} className="text-label text-fg">
              Approve everything
            </label>
            <p id={`${allId}-hint`} className="text-caption text-fg-tertiary">
              Gates, the agents’ permission prompts and script prompts all go ahead without asking you.
            </p>
          </div>
          <Switch
            id={allId}
            aria-describedby={`${allId}-hint`}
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

      {/* The estimate takes the panel's width; Schedule… and Run sit under it, Run last (M6). */}
      <div className="flex flex-col gap-3">
        <div className="min-w-0 text-caption tabular-nums">
          {estimate.figure && <p className="text-fg [overflow-wrap:anywhere]">{estimate.figure}</p>}
          <p className="text-fg-secondary [overflow-wrap:anywhere]">{estimate.basis}</p>
          {prices.slice(0, PRICES_SHOWN).map((item) => (
            <p
              key={item.id}
              className="line-clamp-2 text-fg-tertiary [overflow-wrap:anywhere]"
              title={`Plus ${item.price} if you approve “${item.label}”`}
            >
              Plus {item.price} if you approve “{item.label}”
            </p>
          ))}
          {prices.length > PRICES_SHOWN && (
            <p className="text-fg-tertiary">and {prices.length - PRICES_SHOWN} more paid actions</p>
          )}
        </div>
        <div className="flex items-center justify-end gap-2">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button disabled={starting} onClick={(event) => schedule(event.detail === 0)}>
              Schedule…
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" align="end" className="flex max-w-64 items-center gap-2">
            Run {named ? `“${workflow.title}”` : 'it'} on a timetable, with these inputs <Kbd variant="inverse">S</Kbd>
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <LoadingButton
              variant={busy ? 'secondary' : 'primary'}
              loading={starting}
              className="shrink-0"
              onClick={(event) => void start(event.detail === 0)}
            >
              <Play strokeWidth={1.75} aria-hidden />
              Run
            </LoadingButton>
          </TooltipTrigger>
          <TooltipContent side="bottom" align="end" className="flex max-w-64 items-center gap-2">
            {busy ? (
              `Runs alongside run ${activeRun.number}. Runs that overlap can’t be undone.`
            ) : (
              <>
                {named ? `Run “${workflow.title}”` : 'Run the pipeline'} <Kbd variant="inverse">R</Kbd>
              </>
            )}
          </TooltipContent>
        </Tooltip>
        </div>
      </div>

      {error && <Notice tone="failed">Couldn't start the run: {error}</Notice>}
      <ScheduleForm draft={scheduling?.draft ?? null} instant={scheduling?.instant} onClose={() => setScheduling(null)} />
    </section>
  );
}

/**
 * Which workflow Run starts: a select, because the list can be long, with each workflow's shape as its caption. Under
 * it, what the chosen one does, and a free workflow's subagents.
 */
function WorkflowPicker({
  workflows,
  workflow,
  disabled,
  onChange,
}: {
  workflows: WorkflowInfo[];
  workflow: WorkflowInfo;
  disabled: boolean;
  onChange: (id: string, fromKeyboard: boolean) => void;
}) {
  const id = useId();
  const instant = useInstant();
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={id}>Workflow</Label>
      <Select value={workflow.id} disabled={disabled} onValueChange={(next) => onChange(next, instant.instant)}>
        <SelectTrigger id={id} {...instant.trigger}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent instant={instant.instant} {...instant.content}>
          {workflows.map((item) => (
            <SelectItem key={item.id} value={item.id} description={shape(item)}>
              {item.title}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {(workflow.description || workflow.kind === 'free') && (
        <div className="flex min-w-0 flex-col gap-1.5">
          {workflow.description && <p className="line-clamp-3 text-caption text-fg-tertiary [overflow-wrap:anywhere]">{workflow.description}</p>}
          {workflow.kind === 'free' && workflow.agents.length > 0 && (
            <div className="flex min-w-0 flex-col gap-1">
              <p className="text-caption text-fg-secondary tabular-nums">
                The orchestrator decides who works, up to {formatCount(workflow.maxTurns ?? 20)} turns:
              </p>
              <Chips names={workflow.agents} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** "3 steps", "1 step, a script", "Free, 5 subagents". */
function shape(workflow: WorkflowInfo): string {
  if (workflow.kind === 'free') return `Free, ${formatCount(workflow.agents.length)} ${workflow.agents.length === 1 ? 'subagent' : 'subagents'}`;
  const count = workflow.steps.length;
  if (count === 0) return 'No steps yet';
  const scripts = workflow.steps.filter((step) => step.script).length;
  const base = `${formatCount(count)} ${count === 1 ? 'step' : 'steps'}`;
  if (scripts === 0) return base;
  return scripts === count ? `${base}, ${count === 1 ? 'a script' : 'all scripts'}` : `${base}, ${formatCount(scripts)} ${scripts === 1 ? 'script' : 'scripts'}`;
}
