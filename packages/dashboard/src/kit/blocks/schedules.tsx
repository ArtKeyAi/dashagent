import type { InputField, InputValues, RunInfo, Schedule, WorkflowInfo } from '@dashagent/types';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  AlertDialogTrigger,
  Button,
  Input,
  Kbd,
  Label,
  LoadingButton,
  Notice,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  StatusDot,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useInstant,
  type ButtonProps,
} from '@dashagent/ui';
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { pauseSchedule, proposeSchedule, removeSchedule } from '../../react/actions';
import { useActions } from '../../react/actions-run';
import { useSuite, useRuns, useSchedules } from '../../react/hooks';
import { ClockIcon, XIcon } from '../icons';
import { cronOf, dayName, lastText, presets, scheduleState, whenError, whenOf, whenText, type Preset, type When } from '../schedule';
import { draftOf, FieldsForm, toValues, validate, type Draft } from './fields';
import { errorMessage, modKey } from './util';

/** M6d: a schedule runs a workflow or an action; the action is named by its name. */
const targetTitle = (target: Schedule['target'], workflows: Parameters<typeof workflowTitle>[1]): string =>
  target.kind === 'action' ? target.name : workflowTitle(target.workflow, workflows);

/**
 * Schedules (M6 decision 2): a dashboard proposes one, and only you turn it on, in the app, which asks you at once.
 * It can pause any of the suite's schedules and remove the ones it proposed; it never switches one on or skips
 * its approvals.
 */

const rank = (schedule: Schedule) => (schedule.proposal === 'pending' ? 0 : schedule.on && schedule.problem ? 1 : schedule.proposal === 'declined' ? 3 : 2);

/** A workflow's title. One the suite no longer has gets plain words, not its old id. */
const workflowTitle = (id: string, workflows: readonly WorkflowInfo[] | undefined) => {
  const found = workflows?.find((item) => item.id === id);
  if (found) return found.title;
  if (id === 'default') return 'The default workflow';
  return workflows ? 'A workflow that no longer exists' : id;
};

/** What a proposal can run: a workflow, or (M8b) an action, with the fields of its inputs. */
interface Choice {
  kind: 'workflow' | 'action';
  id: string;
  title: string;
  fields: InputField[];
}

/**
 * The suite's schedules (or one workflow's, with `workflow`, or one action's, with `action`): when each runs, its next
 * fire or why it doesn't, and what happened last. Pause switches one off; Remove takes away one this dashboard
 * proposed. Propose opens a small form (the workflow or action, when, and its inputs).
 */
export function Schedules({
  workflow,
  action,
  propose = true,
}: {
  workflow?: string;
  /** An action's name: only its schedules, and Propose schedules that action. */
  action?: string;
  /** Show Propose. Default on. */
  propose?: boolean;
}) {
  const schedules = useSchedules();
  const suite = useSuite().data;
  const actionTitle = useActions().data?.find((item) => item.name === action)?.title ?? action;
  const runs = useRuns().data;
  // Rows already there on the first load don't animate in; one proposed later does.
  const seen = useRef<Set<string> | null>(null);
  if (schedules.data && seen.current === null) seen.current = new Set(schedules.data.map((schedule) => schedule.id));

  if (!schedules.data) {
    if (schedules.error) {
      return (
        <Notice tone="failed" action={<Button size="sm" onClick={schedules.refresh}>Try again</Button>}>
          Couldn't load the schedules: {schedules.error}
        </Notice>
      );
    }
    return (
      <div aria-hidden className="flex flex-col gap-3">
        <Skeleton className="h-4 w-56" />
        <Skeleton className="h-3.5 w-72" />
      </div>
    );
  }

  // What waits for you first (a proposal, one that can't fire), declined proposals last.
  const shown = schedules.data
    .filter((schedule) =>
      action !== undefined
        ? schedule.target.kind === 'action' && schedule.target.name === action
        : !workflow || (schedule.target.kind !== 'action' && schedule.target.workflow === workflow),
    )
    .sort((a, b) => rank(a) - rank(b));
  const proposeButton = propose && <ProposeScheduleButton workflow={workflow} action={action} />;

  if (shown.length === 0) {
    return (
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <p className="min-w-0 flex-1 basis-60 text-body text-fg-secondary text-pretty">
          {action !== undefined
            ? `${actionTitle} doesn't run on a schedule yet.`
            : workflow
              ? `${workflowTitle(workflow, suite?.workflows)} doesn't run on a schedule yet.`
              : 'Nothing runs on a schedule yet.'}
          {proposeButton && ' Propose one, and the app asks you to turn it on.'}
        </p>
        {proposeButton}
      </div>
    );
  }

  return (
    <div className="min-w-0">
      <ul aria-label="Schedules" className="flex flex-col divide-y divide-border">
        {shown.map((schedule) => (
          <ScheduleRow
            key={schedule.id}
            schedule={schedule}
            workflows={suite?.workflows}
            runs={runs}
            isNew={seen.current !== null && !seen.current.has(schedule.id)}
          />
        ))}
      </ul>
      {proposeButton && <div className="mt-3 flex justify-end">{proposeButton}</div>}
    </div>
  );
}

function ScheduleRow({ schedule, workflows, runs, isNew }: { schedule: Schedule; workflows: readonly WorkflowInfo[] | undefined; runs: readonly RunInfo[] | undefined; isNew: boolean }) {
  const [pausing, setPausing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const when = whenText(schedule.cron);
  const state = scheduleState(schedule);
  const last = lastText(schedule, runs);
  const title = schedule.title || targetTitle(schedule.target, workflows);

  const pause = async () => {
    setPausing(true);
    setError(null);
    try {
      await pauseSchedule({ scheduleId: schedule.id });
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPausing(false);
    }
  };

  return (
    <li className={isNew ? 'appear min-w-0 py-3 first:pt-0' : 'min-w-0 py-3 first:pt-0'}>
      <div className="flex min-w-0 items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 text-body font-medium text-fg [overflow-wrap:anywhere]" title={title}>
            {title}
          </p>
          <p className="mt-0.5 flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-caption text-fg-secondary">
            {when.custom ? <code className="font-mono text-caption [overflow-wrap:anywhere]">{when.text}</code> : <span>{when.text}</span>}
            <span aria-hidden>·</span>
            <span className="min-w-0 [overflow-wrap:anywhere]">{targetTitle(schedule.target, workflows)}</span>
          </p>
          <p className="mt-0.5 flex min-w-0 items-center gap-2 text-caption text-fg-secondary tabular-nums">
            {state.tone && <StatusDot tone={state.tone} />}
            <span className="line-clamp-2 min-w-0 [overflow-wrap:anywhere]">{state.label}</span>
          </p>
          {last && (
            <p className="mt-0.5 line-clamp-2 text-caption text-fg-tertiary tabular-nums [overflow-wrap:anywhere]" title={last}>
              {last}
            </p>
          )}
        </div>
        <div className="-mr-2 flex shrink-0 items-center gap-1">
          {schedule.on && (
            <Tooltip>
              <TooltipTrigger asChild>
                <LoadingButton variant="ghost" size="sm" loading={pausing} onClick={() => void pause()}>
                  Pause
                </LoadingButton>
              </TooltipTrigger>
              <TooltipContent side="bottom">Switches it off. You turn it on again in the app.</TooltipContent>
            </Tooltip>
          )}
          {schedule.createdBy === 'dashboard' && <RemoveButton schedule={schedule} title={title} onError={setError} />}
        </div>
      </div>
      {error && (
        <Notice tone="failed" className="mt-2">
          {error}
        </Notice>
      )}
    </li>
  );
}

/** Remove, for a schedule this dashboard proposed, after a confirm that names it. */
function RemoveButton({ schedule, title, onError }: { schedule: Schedule; title: string; onError: (error: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  const instant = useInstant();

  const remove = async () => {
    setRemoving(true);
    onError(null);
    try {
      await removeSchedule({ scheduleId: schedule.id });
      setOpen(false);
    } catch (cause) {
      setOpen(false);
      onError(errorMessage(cause));
    } finally {
      setRemoving(false);
    }
  };

  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger asChild>
        <Button variant="ghost" size="sm" {...instant.trigger}>
          Remove
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent instant={instant.instant} onEscapeKeyDown={() => instant.setInstant(true)}>
        <AlertDialogTitle>Remove “{title}”?</AlertDialogTitle>
        <AlertDialogDescription>
          {schedule.proposal === 'pending'
            ? 'The proposal goes away, and the app stops asking you about it.'
            : 'It won’t run again. Runs it already started stay in History.'}
        </AlertDialogDescription>
        <div className="mt-6 flex justify-end gap-2">
          <AlertDialogCancel asChild>
            <Button>Cancel</Button>
          </AlertDialogCancel>
          <AlertDialogAction asChild>
            <LoadingButton
              loading={removing}
              className="text-status-failed"
              onClick={(event) => {
                event.preventDefault();
                void remove();
              }}
            >
              <XIcon aria-hidden />
              Remove schedule
            </LoadingButton>
          </AlertDialogAction>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/**
 * Propose a schedule: opens a small form with the workflow (fixed with `workflow`) or the action (with `action`), when
 * it runs (a preset, or any cron) and its inputs, starting from `cron` and `inputs`. The app asks you to turn the
 * proposal on. An action on a schedule runs its script or tool with no agent turn.
 */
export function ProposeScheduleButton({
  workflow,
  action,
  cron = '0 9 * * *',
  title,
  inputs,
  children = 'Propose schedule',
  variant = 'secondary',
  size = 'sm',
  onProposed,
}: {
  /** The workflow's id. Without it (and without `action`), the form offers every workflow. */
  workflow?: string;
  /** An action's name: the schedule runs that action. */
  action?: string;
  /** Where the form starts, such as `0 9 * * *` (every day at 09:00, the default). */
  cron?: string;
  /** The schedule's name. Defaults to the workflow's or action's title. */
  title?: string;
  /** Fixed input values for the workflow or action. */
  inputs?: InputValues;
  children?: ReactNode;
  variant?: ButtonProps['variant'];
  size?: ButtonProps['size'];
  onProposed?: (schedule: Schedule) => void;
}) {
  const suite = useSuite().data;
  const actions = useActions().data;
  const instant = useInstant();
  const [open, setOpen] = useState(false);
  const choices: Choice[] =
    action !== undefined
      ? (actions ?? []).filter((item) => item.name === action).map((item) => ({ kind: 'action', id: item.name, title: item.title, fields: item.inputs }))
      : (suite?.workflows ?? []).map((item) => ({ kind: 'workflow', id: item.id, title: item.title, fields: item.inputs }));
  const loading = !suite || (action !== undefined && !actions);
  const why = loading
    ? 'Loading the suite'
    : action !== undefined
      ? choices.length === 0
        ? `This suite has no action “${action}”.`
        : null
      : workflow !== undefined && !choices.some((item) => item.id === workflow)
        ? `This suite has no workflow “${workflow}”.`
        : choices.length === 0
          ? 'This suite has no workflows.'
          : null;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="inline-flex shrink-0" tabIndex={why ? 0 : undefined}>
            <PopoverTrigger asChild>
              <Button variant={variant} size={size} disabled={why !== null} {...instant.trigger}>
                <ClockIcon aria-hidden />
                {children}
              </Button>
            </PopoverTrigger>
          </span>
        </TooltipTrigger>
        <TooltipContent side="bottom" align="end" className="max-w-72">
          {why ?? 'Proposes a schedule. The app asks you to turn it on.'}
        </TooltipContent>
      </Tooltip>
      <PopoverContent
        align="end"
        className="flex max-h-[min(600px,calc(100vh-80px))] w-[min(400px,calc(100vw-32px))] flex-col overflow-y-auto p-4"
        instant={instant.instant}
        {...instant.content}
      >
        {suite && !why && (
          <ProposeForm
            choices={choices}
            fixed={action ?? workflow}
            cron={cron}
            title={title}
            inputs={inputs}
            onDone={(schedule) => {
              setOpen(false);
              onProposed?.(schedule);
            }}
            onKeyboard={() => instant.setInstant(true)}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

function ProposeForm({
  choices,
  fixed,
  cron,
  title,
  inputs,
  onDone,
  onKeyboard,
}: {
  choices: readonly Choice[];
  fixed: string | undefined;
  cron: string;
  title: string | undefined;
  inputs: InputValues | undefined;
  onDone: (schedule: Schedule) => void;
  onKeyboard: () => void;
}) {
  const formId = useId();
  const instant = useInstant();
  const form = useRef<HTMLDivElement>(null);
  const [choiceId, setChoiceId] = useState(fixed ?? choices[0]!.id);
  const [when, setWhen] = useState<When>(() => whenOf(cron));
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [showErrors, setShowErrors] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const chosen = choices.find((item) => item.id === choiceId) ?? choices[0]!;
  const fields = chosen.fields;
  const kindLabel = chosen.kind === 'action' ? 'Action' : 'Workflow';
  const draft = drafts[chosen.id] ?? draftOf(fields, inputs);
  const errors = validate(fields, draft);
  const timing = whenError(when);
  const set = (change: Partial<When>) => setWhen({ ...when, ...change });

  const send = async () => {
    if (sending) return;
    if (timing || Object.keys(errors).length > 0) {
      setShowErrors(true);
      requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    setSending(true);
    setError(null);
    try {
      const inputs = toValues(fields, draft);
      const target = chosen.kind === 'action' ? { kind: 'action' as const, name: chosen.id, inputs } : { workflow: chosen.id, inputs };
      onDone(await proposeSchedule({ ...(title ? { title } : {}), target, cron: cronOf(when) }));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setSending(false);
    }
  };

  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      onKeyboard();
      void send();
    }
  };

  const whenField = `${formId}-when`;
  return (
    <div ref={form} onKeyDown={onKey} className="flex min-w-0 flex-col">
      <h2 className="text-title-sm text-fg [overflow-wrap:anywhere]">{title ?? 'Propose a schedule'}</h2>
      <p className="mt-0.5 text-caption text-fg-secondary text-pretty">
        The app asks you to turn it on. It runs only once you accept, and its approvals still wait for you.
      </p>

      <div className="mt-4 flex flex-col gap-4">
        {fixed ? (
          <div className="flex min-w-0 flex-col gap-1.5">
            <span className="text-label text-fg">{kindLabel}</span>
            <p className="text-body text-fg [overflow-wrap:anywhere]">{chosen.title}</p>
          </div>
        ) : (
          <div className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor={`${formId}-workflow`}>{kindLabel}</Label>
            <Select value={chosen.id} disabled={sending} onValueChange={setChoiceId}>
              <SelectTrigger id={`${formId}-workflow`} {...instant.trigger}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent instant={instant.instant} {...instant.content}>
                {choices.map((item) => (
                  <SelectItem key={item.id} value={item.id}>
                    {item.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor={whenField}>When</Label>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Select value={when.preset} disabled={sending} onValueChange={(preset) => set({ preset: preset as Preset, cron: when.preset === 'cron' ? when.cron : cronOf(when) || when.cron })}>
              <SelectTrigger id={whenField} className="w-auto min-w-36 flex-1" {...instant.trigger}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent instant={instant.instant} {...instant.content}>
                {presets.map((preset) => (
                  <SelectItem key={preset.value} value={preset.value}>
                    {preset.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {when.preset === 'weekly' && (
              <Select value={String(when.day)} disabled={sending} onValueChange={(day) => set({ day: Number(day) })}>
                <SelectTrigger aria-label="Day" className="w-auto min-w-32" {...instant.trigger}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent instant={instant.instant} {...instant.content}>
                  {[1, 2, 3, 4, 5, 6, 0].map((day) => (
                    <SelectItem key={day} value={String(day)}>
                      {dayName(day)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {(when.preset === 'daily' || when.preset === 'weekdays' || when.preset === 'weekly') && (
              <Input aria-label="Time" type="time" value={when.time} disabled={sending} invalid={showErrors && timing !== null} className="w-36 tabular-nums" onChange={(event) => set({ time: event.target.value })} />
            )}
            {when.preset === 'hourly' && (
              <span className="flex items-center gap-2 text-body text-fg-secondary">
                at
                <Input aria-label="Minutes past the hour" inputMode="numeric" value={when.minute} disabled={sending} invalid={showErrors && timing !== null} className="w-16 tabular-nums" onChange={(event) => set({ minute: event.target.value })} />
                minutes past
              </span>
            )}
          </div>
          {when.preset === 'cron' && (
            <Input aria-label="Cron" value={when.cron} placeholder="0 9 * * 1-5" disabled={sending} invalid={showErrors && timing !== null} className="font-mono" onChange={(event) => set({ cron: event.target.value })} />
          )}
          {showErrors && timing ? <p className="text-caption text-status-failed">{timing}</p> : <WhenHint when={when} />}
        </div>

        {fields.length > 0 && (
          <FieldsForm
            fields={fields}
            draft={draft}
            errors={showErrors ? errors : {}}
            disabled={sending}
            onChange={(id, value) => setDrafts({ ...drafts, [chosen.id]: { ...draft, [id]: value } })}
          />
        )}
      </div>

      {error && (
        <Notice tone="failed" className="mt-3">
          Couldn't propose it: {error}
        </Notice>
      )}
      <div className="mt-4 flex items-center justify-end gap-3">
        <span className="text-caption text-fg-tertiary">
          <Kbd>{modKey}</Kbd> <Kbd>Enter</Kbd>
        </span>
        <LoadingButton variant="primary" loading={sending} onClick={() => void send()}>
          Propose schedule
        </LoadingButton>
      </div>
    </div>
  );
}

/** The chosen timing read back, so a custom cron or an hour's minute says what it means. */
function WhenHint({ when }: { when: When }) {
  const cron = cronOf(when);
  if (!cron) return null;
  const words = whenText(cron);
  return (
    <p className="text-caption text-fg-tertiary">
      {words.custom ? 'The app checks the cron when you propose it.' : `${words.text}, in this computer's time zone.`}
    </p>
  );
}
