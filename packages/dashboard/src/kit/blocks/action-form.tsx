import type { ActionInfo, ActionResult, InputValue, InputValues, RecordRow, RunId } from '@halfdesk/types';
import { Button, cn, formatCount, LoadingButton, Notice, Popover, PopoverContent, PopoverTrigger } from '@halfdesk/ui';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { runAction, useActions } from '../../react/actions-run';
import { useSuite } from '../../react/hooks';
import { XIcon } from '../icons';
import { inputsFromRecord } from '../records';
import { Sheet } from '../sheet';
import { StatusMark } from '../status-mark';
import { FieldList } from './document-view';
import { draftOf, FieldsForm, toValues, validate, type Draft } from './fields';
import { Started } from './task-button';
import { errorMessage } from './util';

/** M6d: a declared action's inputs as a form, with its result in place; and what `ActionButton` shares with it. */

type Quick = Extract<ActionResult, { kind: 'quick' }>;

/** A row the action acts on: its fields fill the inputs of the same name, and the action gets the row. */
export type ActionRow = { collection?: undefined; record?: undefined } | { collection: string; record: RecordRow };

/** The values that are there: a row's empty field fills nothing. */
const present = (inputs: Readonly<Record<string, InputValue | null | undefined>> = {}): InputValues =>
  Object.fromEntries(Object.entries(inputs).filter((entry): entry is [string, InputValue] => entry[1] !== null && entry[1] !== undefined));

/** One action's call from a dashboard: its declaration, the inputs given so far, and its last quick result or run. */
export function useActionCall(name: string, { inputs, collection, record }: { inputs?: Readonly<Record<string, InputValue | null | undefined>>; collection?: string; record?: RecordRow }) {
  const suite = useSuite().data;
  const actions = useActions();
  const info: ActionInfo | null = actions.data?.find((item) => item.name === name) ?? null;
  const fields = info?.inputs ?? [];
  const given: InputValues = { ...(record ? inputsFromRecord(fields, record.fields) : {}), ...present(inputs) };
  const [busy, setBusy] = useState(false);
  const [quick, setQuick] = useState<Quick | null>(null);
  const [runId, setRunId] = useState<RunId | null>(null);
  const [error, setError] = useState<string | null>(null);

  const missing = !!actions.data && !info;
  const why = !actions.data
    ? 'Loading the actions'
    : !info
      ? `This suite has no action “${name}”.`
      : suite?.needsSetup
        ? 'Finish the suite’s setup to run it.'
        : null;

  /** Runs it with these values on top of the given ones. True when it ran (a quick result or a started run). */
  const run = async (values: InputValues = {}): Promise<boolean> => {
    if (busy || why) return false;
    setBusy(true);
    setError(null);
    setQuick(null);
    try {
      const result = await runAction(name, { ...given, ...values }, collection && record ? { record: { collection, id: record.id } } : {});
      if (result.kind === 'quick') setQuick(result);
      else setRunId(result.run.id);
      return true;
    } catch (cause) {
      setError(errorMessage(cause));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const dismiss = () => {
    setQuick(null);
    setError(null);
  };
  return { info, fields, given, why, missing, busy, quick, runId, error, run, dismiss };
}

/** How many lines a result takes: its summary, then one per output field (or item). */
function resultLines(result: Quick): number {
  const { output } = result;
  const rows = output === null || output === undefined ? 0 : Array.isArray(output) ? output.length : typeof output === 'object' ? Object.keys(output).length : 1;
  return (result.summary ? 1 : 0) + rows;
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** The output: an object as the quiet key-value list, anything else as formatted JSON. */
function Output({ output }: { output: unknown }) {
  if (output === null || output === undefined) return null;
  if (isRecord(output)) return <FieldList fields={output} />;
  return (
    <pre className="overflow-x-auto rounded-xs bg-bg-subtle p-2 font-mono text-caption text-fg select-text [overflow-wrap:anywhere] whitespace-pre-wrap">
      {typeof output === 'string' ? output : JSON.stringify(output, null, 2)}
    </pre>
  );
}

/** A failed action: the failed dot and the error's first line, with the rest in a popover. */
function Failure({ error }: { error: string }) {
  const [first, ...rest] = error.trim().split(/\r?\n/);
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-body text-fg">
      <StatusMark mark={{ tone: 'failed', label: 'Failed' }} />
      <span className="min-w-0 truncate" title={first}>
        {first}
      </span>
      {rest.length > 0 && (
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="sm" className="h-6 shrink-0 text-caption">
              Details
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="max-h-80 w-[min(420px,calc(100vw-32px))] overflow-y-auto p-3">
            <pre className="font-mono text-caption whitespace-pre-wrap text-fg select-text [overflow-wrap:anywhere]">{error.trim()}</pre>
          </PopoverContent>
        </Popover>
      )}
    </span>
  );
}

/** True when the output holds something to show: not empty, and not only what the summary already says. */
const hasDetails = (output: unknown): boolean =>
  output !== null && output !== undefined && output !== '' && !(Array.isArray(output) && output.length === 0) && !(isRecord(output) && Object.keys(output).length === 0);

/**
 * A quick action's result in place: its `RESULT:` line, the human summary. The output (fields meant for agents and
 * scripts) stays behind Details: inline as the quiet key-value list, or in a sheet when it's over six lines. It stays
 * until dismissed or run again, and never offers Undo: a quick action leaves no trace.
 */
export function ActionOutcome({ title, quick, error, onDismiss }: { title: string; quick: Quick | null; error: string | null; onDismiss: () => void }) {
  const [details, setDetails] = useState(false);
  const [sheet, setSheet] = useState(false);
  const shown = useRef<Quick | null>(null);
  useEffect(() => {
    // A new result starts folded.
    if (quick !== shown.current) {
      shown.current = quick;
      setDetails(false);
      setSheet(false);
    }
  }, [quick]);
  const failed = error ?? (quick && !quick.ok ? (quick.error ?? quick.summary ?? 'The action failed.') : null);
  if (!quick && !error) return null;
  const long = quick !== null && resultLines(quick) > 6;
  // Text output with no summary is the summary.
  const line = quick?.summary ?? (typeof quick?.output === 'string' ? quick.output.trim() : null);
  const more = quick !== null && hasDetails(quick.output) && !(typeof quick.output === 'string' && !quick.summary);

  return (
    <div className="appear flex min-w-0 items-start gap-2" role="status">
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        {failed ? (
          <Failure error={failed} />
        ) : (
          quick && (
            <>
              <p className="line-clamp-4 text-body text-fg [overflow-wrap:break-word] select-text" title={line && line.length > 200 ? line : undefined}>
                {line || (quick.records === 0 ? 'Done.' : null)}
                {quick.records > 0 && (
                  <span className="text-fg-tertiary">
                    {line ? ' · ' : ''}
                    {formatCount(quick.records)} {quick.records === 1 ? 'row' : 'rows'} updated
                  </span>
                )}
              </p>
              {more && (
                <span>
                  <Button variant="ghost" size="sm" className="-ml-2" aria-expanded={long ? undefined : details} onClick={() => (long ? setSheet(true) : setDetails((open) => !open))}>
                    {details ? 'Hide details' : 'Details'}
                  </Button>
                </span>
              )}
              {more && details && !long && <Output output={quick.output} />}
            </>
          )
        )}
      </div>
      <Button variant="ghost" size="sm" className="size-7 shrink-0 p-0" aria-label="Dismiss the result" onClick={onDismiss}>
        <XIcon aria-hidden className="size-3.5" />
      </Button>
      {quick && more && long && (
        <Sheet open={sheet} onOpenChange={setSheet} title={title} description={line ?? undefined}>
          <Output output={quick.output} />
        </Sheet>
      )}
    </div>
  );
}

/**
 * A declared action's inputs as a form (`useActions()` lists them), with the action's title as its submit button
 * (Enter). Fixed `inputs`, or a data row's fields of the same name, fill the form first. A quick action's result shows
 * under the form; a tracked one's run shows beside the button. Your own click never asks unless the action is gated.
 */
export function ActionForm({
  name,
  inputs,
  collection,
  record,
  onDone,
  className,
}: {
  /** The action's name in `suite.yaml`, such as `check-post`. */
  name: string;
  /** Fixed input values; they win over the row's. */
  inputs?: Readonly<Record<string, InputValue | null | undefined>>;
  /** Called when it ran: a quick result arrived, or a tracked run started. */
  onDone?: () => void;
  className?: string;
} & ActionRow) {
  const call = useActionCall(name, { inputs, collection, record });
  return <ActionFormBody call={call} name={name} onDone={onDone} className={className} />;
}

/** The form itself, for `ActionForm` and `ActionButton`'s popover, over one shared call. */
export function ActionFormBody({
  call,
  name,
  onDone,
  className,
  outcome = true,
}: {
  call: ReturnType<typeof useActionCall>;
  name: string;
  onDone?: () => void;
  className?: string;
  /** Shows the quick result under the form (the button shows it under itself instead). */
  outcome?: boolean;
}) {
  const { info, fields, given, why, missing, busy, quick, runId, error, run, dismiss } = call;
  const form = useRef<HTMLFormElement>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [showErrors, setShowErrors] = useState(false);
  const current = draft ?? draftOf(fields, given);
  const errors = validate(fields, current);
  const title = info?.title ?? name;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (Object.keys(errors).length > 0) {
      setShowErrors(true);
      requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    if (await run(toValues(fields, current))) {
      setShowErrors(false);
      onDone?.();
    }
  };

  return (
    <div className={cn('flex min-w-0 flex-col gap-3', className)}>
      <form ref={form} className="flex flex-col gap-4" onSubmit={(event) => void submit(event)} noValidate>
        {info?.description && <p className="text-caption text-fg-secondary [overflow-wrap:anywhere]">{info.description}</p>}
        {fields.length > 0 && (
          <FieldsForm fields={fields} draft={current} errors={showErrors ? errors : {}} disabled={busy} onChange={(id, value) => setDraft({ ...current, [id]: value })} />
        )}
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-1">
          {runId && <Started runId={runId} />}
          <LoadingButton type="submit" variant="secondary" loading={busy} disabled={!!why} title={why ?? undefined}>
            <span className="max-w-60 truncate">{title}</span>
          </LoadingButton>
        </div>
      </form>
      {missing && why && <Notice tone="neutral">{why}</Notice>}
      {!outcome && error && <Notice tone="failed">{error}</Notice>}
      {outcome && <ActionOutcome title={title} quick={quick} error={error} onDismiss={dismiss} />}
    </div>
  );
}
