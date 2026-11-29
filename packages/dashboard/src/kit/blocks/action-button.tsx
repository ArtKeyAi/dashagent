import type { InputValue, RecordRow } from '@dashagent/types';
import { LoadingButton, Popover, PopoverContent, PopoverTrigger, Tooltip, TooltipContent, TooltipTrigger, type ButtonProps } from '@dashagent/ui';
import { useRef, useState, type ReactNode } from 'react';
import { showApproval } from '../../react/actions';
import { useRun } from '../../react/hooks';
import { isActive } from '../../react/live';
import { StatusMark } from '../status-mark';
import { ActionFormBody, ActionOutcome, runLabel, useActionCall } from './action-form';
import { draftOf, validate } from './fields';
import { errorMessage } from './util';

/**
 * M6d: runs a declared action, as your click: an ungated one runs at once, in any mode, and a gated one waits at its
 * gate in the app. Inputs come from `inputs`, or a row's fields matched by name; when some are still missing, a click
 * opens the action's form in a popover. A quick action's result shows under the button. A tracked one turns the
 * button into its run ("Running · stage", or "Waiting for you", which opens the approval sheet) until it ends.
 */
export function ActionButton({
  name,
  inputs,
  collection,
  record,
  children,
  variant,
  size,
}: {
  /** The action's name in `suite.yaml`, such as `check-post`. */
  name: string;
  /** Fixed input values; they win over the row's. A missing or null value is left out. */
  inputs?: Readonly<Record<string, InputValue | null | undefined>>;
  /** The collection `record` belongs to. */
  collection?: string;
  record?: RecordRow;
  /** The label, in the field's words. Defaults to the action's title. */
  children?: ReactNode;
  /** A 28px ghost in a table row, secondary elsewhere. */
  variant?: ButtonProps['variant'];
  size?: ButtonProps['size'];
}) {
  const call = useActionCall(name, { inputs, collection, record });
  const { info, fields, given, why, busy, quick, runId, error, run, dismiss } = call;
  const live = useRun(runId).data;
  const going = live && isActive(live) ? live : null;
  const button = useRef<HTMLButtonElement>(null);
  const [width, setWidth] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  const [approvalError, setApprovalError] = useState<string | null>(null);
  const inRow = !!record;
  const label = children ?? info?.title ?? name;
  const needsForm = Object.keys(validate(fields, draftOf(fields, given))).length > 0;

  const click = async () => {
    setApprovalError(null);
    if (going) {
      // Waiting at its gate: the app's approval sheet decides it. A dashboard never approves.
      const gate = going.gates.find((item) => item.state === 'pending');
      if (going.status === 'waiting' && gate) await showApproval({ runId: going.id, stepId: gate.stepId }).catch((cause: unknown) => setApprovalError(errorMessage(cause)));
      return;
    }
    if (needsForm) {
      setOpen(true);
      return;
    }
    setWidth(button.current?.offsetWidth ?? null);
    await run();
  };

  const state = going ? runLabel(going) : null;
  return (
    <div className="flex min-w-0 flex-col items-start gap-2">
      <Popover open={open} onOpenChange={(next) => (next ? void click() : setOpen(false))}>
        <Tooltip>
          <TooltipTrigger asChild>
            {/* A disabled button gets no pointer events, so the wrapper carries the tooltip that says why. */}
            <span className="inline-flex max-w-full shrink-0" tabIndex={why ? 0 : undefined}>
              <PopoverTrigger asChild>
                <LoadingButton
                  ref={button}
                  variant={variant ?? (inRow ? 'ghost' : 'secondary')}
                  size={size ?? (inRow ? 'sm' : 'md')}
                  loading={busy && !open}
                  disabled={!!why}
                  aria-live="polite"
                  // While its run goes, the button keeps the width it had, and the stage gives way.
                  style={state && width ? { width } : undefined}
                  onClick={(event) => {
                    // The popover opens only for the form; a click with nothing to fill runs it here.
                    if (!needsForm || going) {
                      event.preventDefault();
                      void click();
                    }
                  }}
                >
                  {state ? (
                    <>
                      <StatusMark mark={state.mark} />
                      <span className="min-w-0 truncate" title={state.text}>
                        {state.text}
                      </span>
                    </>
                  ) : (
                    <span className="max-w-60 truncate">{label}</span>
                  )}
                </LoadingButton>
              </PopoverTrigger>
            </span>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="max-w-72">
            {why ?? state?.text ?? info?.description ?? (typeof label === 'string' ? label : name)}
          </TooltipContent>
        </Tooltip>
        <PopoverContent align="start" className="flex max-h-[min(560px,calc(100vh-80px))] w-[min(380px,calc(100vw-32px))] flex-col overflow-y-auto p-4">
          <h2 className="mb-2 text-title-sm text-fg [overflow-wrap:anywhere]">{info?.title ?? name}</h2>
          <ActionFormBody
            call={call}
            name={name}
            outcome={false}
            onDone={() => {
              setWidth(button.current?.offsetWidth ?? null);
              setOpen(false);
            }}
          />
        </PopoverContent>
      </Popover>
      <ActionOutcome title={info?.title ?? name} quick={quick} error={error ?? approvalError} onDismiss={() => {
          dismiss();
          setApprovalError(null);
        }} />
    </div>
  );
}
