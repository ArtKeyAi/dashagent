import type { PipelineDetail, RunInfo, StepEstimate } from '@dashagent/types';
import { ChevronRight, Play } from 'lucide-react';
import { useRef, useState } from 'react';
import { Kbd } from '@/components/ui/kbd';
import { Notice } from '@/components/ui/notice';
import { LoadingButton } from '@/components/ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { call, errorMessage } from '@/lib/data';
import { useHotkey } from '@/lib/use-hotkey';
import { cn } from '@/lib/utils';
import { describeRunEstimate, formatPrice } from './describe';
import { InputsForm } from './inputs-form';
import { summarize, toValues, validate, type Draft } from './inputs';

const PRICES_SHOWN = 3;

/**
 * The panel's primary action: the inputs (folded to one line once the pipeline has run), what the next run should
 * cost, and Run (R). One run at a time: while one is going, Run waits for it.
 */
export function RunForm({
  pipeline,
  draft,
  onDraft,
  expanded,
  onExpanded,
  activeRun,
  estimates,
  onStarted,
  onShow,
}: {
  pipeline: PipelineDetail;
  draft: Draft;
  onDraft: (draft: Draft) => void;
  expanded: boolean;
  onExpanded: (expanded: boolean) => void;
  activeRun: RunInfo | null;
  estimates: StepEstimate[] | null;
  onStarted: (run: RunInfo, fromKeyboard: boolean) => void;
  /** Brings the Run tab forward, for R pressed on another tab. */
  onShow: () => void;
}) {
  const [starting, setStarting] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const form = useRef<HTMLDivElement>(null);
  const fields = pipeline.inputs;
  const errors = validate(fields, draft);
  const blocked = activeRun !== null;

  const start = async (fromKeyboard: boolean) => {
    if (starting || blocked) return;
    if (Object.keys(errors).length > 0) {
      setShowErrors(true);
      onExpanded(true);
      // Focus the first field to fix once the form has opened.
      requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    setStarting(true);
    setError(null);
    try {
      const run = await call('runs.start', { pipelineId: pipeline.id, inputs: toValues(fields, draft) });
      setShowErrors(false);
      onExpanded(false);
      onStarted(run, fromKeyboard);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setStarting(false);
    }
  };

  useHotkey(
    'r',
    () => {
      onShow();
      void start(true);
    },
    { enabled: !blocked && !starting },
  );

  const estimate =
    pipeline.steps.length === 0
      ? { figure: null, basis: 'No estimate yet: the coordinator picks the steps as it goes.' }
      : estimates === null
        ? { figure: null, basis: 'Estimating the cost' }
        : describeRunEstimate(estimates);
  const prices = (estimates ?? []).flatMap((item) => {
    const step = pipeline.steps.find((s) => s.id === item.stepId);
    return item.price && step ? [{ id: item.stepId, label: step.gate?.label ?? step.title, price: formatPrice(item.price) }] : [];
  });

  return (
    <section aria-label="New run" className="flex flex-col gap-3">
      {fields.length > 0 && (
        <div ref={form}>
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

      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 pt-0.5 text-caption tabular-nums">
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
        <Tooltip>
          <TooltipTrigger asChild>
            {/* A disabled button gets no pointer events, so the wrapper carries the tooltip that says why. */}
            <span className="inline-flex shrink-0" tabIndex={blocked ? 0 : undefined}>
              <LoadingButton variant={blocked ? 'secondary' : 'primary'} loading={starting} disabled={blocked} onClick={(event) => void start(event.detail === 0)}>
                <Play strokeWidth={1.75} aria-hidden />
                Run
              </LoadingButton>
            </span>
          </TooltipTrigger>
          <TooltipContent side="bottom" align="end" className="flex max-w-64 items-center gap-2">
            {blocked ? (
              `Run ${activeRun.number} is still going. Run again once it ends.`
            ) : (
              <>
                Run the pipeline <Kbd variant="inverse">R</Kbd>
              </>
            )}
          </TooltipContent>
        </Tooltip>
      </div>

      {error && <Notice tone="failed">Couldn't start the run: {error}</Notice>}
    </section>
  );
}
