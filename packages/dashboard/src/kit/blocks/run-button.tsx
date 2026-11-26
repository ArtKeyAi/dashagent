import type { DashboardPipeline, RunInfo, StepEstimate } from '@dashagent/types';
import {
  Kbd,
  LoadingButton,
  Notice,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useInstant,
} from '@dashagent/ui';
import { useRef, useState, type KeyboardEvent } from 'react';
import { startRun } from '../../react/actions';
import { useEstimate, usePipeline, useRuns } from '../../react/hooks';
import { isActive } from '../../react/live';
import { describeRunEstimate, formatPrice, heldUntil, isHeld, runTitle } from '../format';
import { PlayIcon } from '../icons';
import { draftOf, FieldsForm, toValues, validate, type Draft } from './fields';
import { errorMessage, modKey, useHotkey } from './util';

const PRICES_SHOWN = 3;

/** The steps a run takes: a step turned off (M6, `enabled: false`) is skipped. */
const stepsOn = (pipeline: DashboardPipeline | undefined) => pipeline?.steps.filter((step) => step.enabled !== false) ?? [];

function estimateOf(pipeline: DashboardPipeline | undefined, estimates: StepEstimate[] | undefined) {
  if (pipeline && pipeline.steps.length === 0) return { figure: null, basis: 'No estimate yet: the coordinator picks the steps as it goes.' };
  if (pipeline && stepsOn(pipeline).length === 0) return { figure: null, basis: 'Every step is turned off, so a run has nothing to do.' };
  if (!estimates) return { figure: null, basis: 'Estimating the cost' };
  return describeRunEstimate(estimates);
}

function pricesOf(pipeline: DashboardPipeline | undefined, estimates: StepEstimate[] | undefined) {
  return (estimates ?? []).flatMap((item) => {
    const step = stepsOn(pipeline).find((s) => s.id === item.stepId);
    return item.price && step ? [{ id: item.stepId, label: step.gate?.label ?? step.title, price: formatPrice(item.price) }] : [];
  });
}

/**
 * The pipeline's Run (R): with inputs, it opens the inputs form with what the run should cost; without, it starts at
 * once. It runs the default workflow (`WorkflowButton` runs the others). Runs may overlap: one that's going doesn't
 * block another, and the tooltip says so.
 */
export function RunButton({
  label = 'Run',
  onStarted,
  shortcut = true,
}: {
  label?: string;
  /** Called with the new run, for example to show its page. */
  onStarted?: (run: RunInfo) => void;
  /** R starts the run. Turn it off when a page has two Run buttons. */
  shortcut?: boolean;
}) {
  const pipeline = usePipeline().data;
  const runs = useRuns().data;
  const estimates = useEstimate().data;
  const instant = useInstant();
  const form = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [starting, setStarting] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fields = pipeline?.inputs ?? [];
  const current = draft ?? draftOf(fields);
  const errors = validate(fields, current);
  const active = runs?.find((run) => run.kind === 'pipeline' && isActive(run)) ?? null;
  // Runs may overlap (M5b D12): a run that's going doesn't block another.
  const blocked = !pipeline || !runs || pipeline.needsSetup;
  const estimate = estimateOf(pipeline, estimates);
  const prices = pricesOf(pipeline, estimates);

  const start = async () => {
    if (starting || blocked) return;
    if (Object.keys(errors).length > 0) {
      setShowErrors(true);
      setOpen(true);
      requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    setStarting(true);
    setError(null);
    try {
      const run = await startRun({ inputs: toValues(fields, current) });
      setOpen(false);
      setShowErrors(false);
      onStarted?.(run);
    } catch (cause) {
      setError(errorMessage(cause));
      setOpen(true);
    } finally {
      setStarting(false);
    }
  };

  const onOpenChange = (next: boolean) => {
    if (next && fields.length === 0) {
      void start();
      return;
    }
    setOpen(next);
    if (!next) setError(null);
  };

  useHotkey(
    'r',
    () => {
      instant.setInstant(true);
      onOpenChange(true);
    },
    shortcut && !blocked && !starting && !open,
  );

  const onFormKey = (event: KeyboardEvent) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      // Started from the keyboard: the form closes at once (DESIGN.md: keyboard actions don't animate).
      instant.setInstant(true);
      void start();
    }
  };

  const why = !pipeline || !runs ? 'Loading the pipeline' : pipeline.needsSetup ? 'Finish the pipeline’s setup to run it.' : null;

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <Tooltip>
        <TooltipTrigger asChild>
          {/* A disabled button gets no pointer events, so the wrapper carries the tooltip that says why. */}
          <span className="inline-flex shrink-0" tabIndex={blocked ? 0 : undefined}>
            <PopoverTrigger asChild>
              <LoadingButton variant={blocked ? 'secondary' : 'primary'} loading={starting && !open} disabled={blocked} {...instant.trigger}>
                <PlayIcon aria-hidden />
                {label}
              </LoadingButton>
            </PopoverTrigger>
          </span>
        </TooltipTrigger>
        <TooltipContent side="bottom" align="end" className="max-w-72">
          {why ?? (
            <span className="flex flex-col gap-0.5">
              <span className="flex items-center gap-2">
                Run the pipeline {shortcut && <Kbd variant="inverse">R</Kbd>}
              </span>
              {estimate.figure && <span className="opacity-80 tabular-nums">{estimate.figure}</span>}
              {active && (
                <span className="opacity-80">
                  {runTitle(active)} is {isHeld(active) ? heldUntil(active.held).replace(/^H/, 'h') : 'still going'}; this one runs beside it.
                </span>
              )}
            </span>
          )}
        </TooltipContent>
      </Tooltip>
      <PopoverContent
        align="end"
        className="flex max-h-[min(560px,calc(100vh-80px))] w-[min(380px,calc(100vw-32px))] flex-col overflow-y-auto p-4"
        instant={instant.instant}
        {...instant.content}
        onKeyDown={onFormKey}
      >
        <h2 className="text-title-sm text-fg [overflow-wrap:anywhere]">{pipeline ? `Run ${pipeline.name}` : 'New run'}</h2>
        {fields.length > 0 && (
          <div ref={form} className="mt-3">
            <FieldsForm
              fields={fields}
              draft={current}
              errors={showErrors ? errors : {}}
              disabled={starting}
              onChange={(id, value) => setDraft({ ...current, [id]: value })}
            />
          </div>
        )}
        <div className="mt-4 text-caption tabular-nums">
          {estimate.figure && <p className="text-fg [overflow-wrap:anywhere]">{estimate.figure}</p>}
          <p className="text-fg-secondary [overflow-wrap:anywhere]">{estimate.basis}</p>
          {prices.slice(0, PRICES_SHOWN).map((item) => (
            <p key={item.id} className="line-clamp-2 text-fg-tertiary [overflow-wrap:anywhere]">
              Plus {item.price} if you approve “{item.label}”
            </p>
          ))}
          {prices.length > PRICES_SHOWN && <p className="text-fg-tertiary">and {prices.length - PRICES_SHOWN} more paid actions</p>}
        </div>
        {error && (
          <Notice tone="failed" className="mt-3">
            Couldn't start the run: {error}
          </Notice>
        )}
        <div className="mt-4 flex items-center justify-end gap-3">
          <span className="text-caption text-fg-tertiary">
            <Kbd>{modKey}</Kbd> <Kbd>Enter</Kbd>
          </span>
          <LoadingButton variant="primary" loading={starting} disabled={blocked} onClick={() => void start()}>
            <PlayIcon aria-hidden />
            Start run
          </LoadingButton>
        </div>
      </PopoverContent>
    </Popover>
  );
}
