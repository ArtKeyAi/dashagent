import type { DeclaredAction, DeclaredCollection, RunInfo, Schedule, WorkflowInfo } from '@dashagent/types';
import { Ellipsis, Pencil, Trash2 } from 'lucide-react';
import { useState } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Badge,
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  LoadingButton,
  Notice,
  StatusDot,
  Switch,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useInstant,
} from '@dashagent/ui';
import { call, errorMessage } from '@/lib/data';
import { capitalize, lastText, nextText, proposerLabel, runNowText, scheduleTone, whenText, workflowTitle } from './describe';
import { useRowLabel } from './use-schedules';

type Busy = 'run' | 'switch' | 'accept' | 'decline' | 'skip' | 'remove' | null;

/**
 * One schedule: its name, when it repeats and the next fire, what happened last, Run now, a switch and a menu (Edit,
 * Remove). Only state gets colour: a fire that couldn't start (red), a proposal or a paused Skip approval waiting for
 * you (amber). A healthy schedule has no dot; its switch says whether it's on.
 *
 * Run now (a quiet ghost, not on a proposal) starts the target once, as its next fire would; the timetable stays. What
 * it started ("Started run 4.") takes the last line's place; why it didn't start is a neutral line under the row (a run
 * still going isn't a fault) until the next click. Only a quick action that ran and failed is red.
 */
export function ScheduleRow({
  schedule,
  pausedAll,
  runs,
  workflows,
  actions,
  collections,
  showWorkflow = false,
  onEdit,
  onChanged,
  onRemoved,
}: {
  schedule: Schedule;
  pausedAll: boolean;
  /** The suite's runs, to say how the last fire's run went. */
  runs?: RunInfo[] | null;
  workflows?: WorkflowInfo[] | null;
  /** The suite's actions, to name an action a schedule runs by its title. */
  actions?: DeclaredAction[] | null;
  /** The suite's collections, to name a data row by its collection's title. */
  collections?: DeclaredCollection[] | null;
  /** Name the workflow or action under the title (where rows from many workflows and actions mix). */
  showWorkflow?: boolean;
  onEdit: (schedule: Schedule, fromKeyboard: boolean) => void;
  onChanged: (schedule: Schedule) => void;
  onRemoved: (scheduleId: string) => void;
}) {
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  /** Run now's result, until the next click. `started`: what the schedule's last event was then, and the run it started. */
  const [ran, setRan] = useState<{ text: string; failed: boolean; started: { before: number | null; runId: string | null } | null } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const menu = useInstant();
  const tone = scheduleTone(schedule);
  const when = whenText(schedule.cron);
  const last = lastText(schedule, runs);
  const proposer = proposerLabel(schedule.createdBy);
  const pending = schedule.proposal === 'pending';
  const skipping = schedule.preApproved && !schedule.preApprovalPaused;
  const on = schedule.on && schedule.proposal === null;
  const target = schedule.target;
  const what = target.kind === 'action' ? (actions?.find((action) => action.name === target.name)?.title ?? target.name) : workflowTitle(target.workflow, workflows);
  // Worth naming when the suite has more than one thing a schedule can run.
  const several = (workflows?.length ?? 0) + (actions?.length ?? 0) > 1 || target.kind === 'action';
  const row = useRowLabel(schedule.suiteId, schedule.target.record, collections);
  const latest = schedule.events.at(-1);
  // What Run now started stands in for the last line, until something else happens to the schedule (a hold, a fire), or
  // until the suite's runs know its run: then the last line says it with its state ("· waiting for you").
  const known = !!ran?.started?.runId && !!runs?.some((r) => r.id === ran.started?.runId);
  const started = ran?.started && !known ? (latest?.at ?? null) === ran.started.before || (latest?.manual === true && latest.runId === ran.started.runId) : false;

  const act = async (kind: Exclude<Busy, 'run' | null>, run: () => Promise<Schedule | null>) => {
    setBusy(kind);
    setError(null);
    setRan(null);
    try {
      const next = await run();
      if (next) onChanged(next);
      else onRemoved(schedule.id);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(null);
    }
  };

  const runNow = async () => {
    const before = latest?.at ?? null;
    setBusy('run');
    setError(null);
    setRan(null);
    try {
      const result = await call('schedules.runNow', { scheduleId: schedule.id });
      setRan(
        result.kind === 'quick' && !result.ok
          ? { text: `Couldn’t run it: ${result.error ?? 'the action failed.'}`, failed: true, started: null }
          : { text: runNowText(result), failed: false, started: { before, runId: result.kind === 'run' ? result.run.id : null } },
      );
    } catch (cause) {
      setRan({ text: `Not started: ${errorMessage(cause)}`, failed: false, started: null });
    } finally {
      setBusy(null);
    }
  };

  return (
    <li className="flex min-w-0 items-start gap-3 py-3">
      <div className="min-w-0 flex-1">
        <p className="flex min-w-0 items-center gap-2">
          {tone && <StatusDot tone={tone} />}
          <span className={cn('min-w-0 truncate text-body font-medium', on || pending ? 'text-fg' : 'text-fg-secondary')} title={schedule.title}>
            {schedule.title}
          </span>
          {skipping && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Badge tabIndex={0}>Skip approval</Badge>
              </TooltipTrigger>
              <TooltipContent side="bottom" className="max-w-64">
                Paying, publishing, sending and deleting go ahead without asking, as pre-approved by you.
                {schedule.approveAll && ' So do the agents’ permission and script prompts.'}
              </TooltipContent>
            </Tooltip>
          )}
        </p>
        {showWorkflow && several && what !== schedule.title && (
          <p className="truncate text-caption text-fg-secondary" title={what}>
            {target.kind === 'action' ? `Runs the action “${what}”` : target.workflow === 'default' ? 'Runs the suite' : `Runs “${what}”`}
          </p>
        )}
        {row && (
          // The row's name gives way last: a long collection title is capped, so it can't push the name out.
          <p className="flex min-w-0 gap-1 text-caption text-fg-secondary">
            <span className="min-w-0 truncate" title={row.name}>
              With the row {row.name}
            </span>
            <span className="max-w-[40%] shrink-0 truncate text-fg-tertiary" title={row.collection}>
              in {row.collection}
            </span>
          </p>
        )}
        <p className="min-w-0 text-caption text-fg-secondary tabular-nums [overflow-wrap:anywhere]">
          {when.custom ? <span className="font-mono">{when.text}</span> : capitalize(when.text)}{' '}
          {/* The separator wraps with what follows it, never at a line's end. */}
          <span className={cn('whitespace-nowrap', !on && !pending && 'text-fg-tertiary')}>· {nextText(schedule, pausedAll)}</span>
        </p>
        {pending ? (
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <p className="text-caption text-fg-secondary">Proposed by {proposer}. Its gates will wait for you.</p>
            <div className="flex items-center gap-1.5">
              <LoadingButton size="sm" loading={busy === 'accept'} disabled={busy !== null && busy !== 'accept'} onClick={() => void act('accept', () => call('schedules.accept', { scheduleId: schedule.id }))}>
                Turn on
              </LoadingButton>
              <LoadingButton variant="ghost" size="sm" loading={busy === 'decline'} disabled={busy !== null && busy !== 'decline'} onClick={() => void act('decline', () => call('schedules.decline', { scheduleId: schedule.id }))}>
                Decline
              </LoadingButton>
            </div>
          </div>
        ) : (
          <>
            {started && ran ? (
              <p role="status" className="appear line-clamp-2 text-caption text-fg-secondary [overflow-wrap:anywhere]">
                {ran.text}
              </p>
            ) : schedule.on && schedule.problem ? (
              <p className="line-clamp-3 text-caption text-fg-secondary [overflow-wrap:anywhere]" title={schedule.problem}>
                {schedule.problem}
              </p>
            ) : (
              last && (
                <p className="line-clamp-2 text-caption text-fg-tertiary [overflow-wrap:anywhere]" title={last.length > 80 ? last : undefined}>
                  {last}
                </p>
              )
            )}
            {proposer && <p className="text-caption text-fg-tertiary">Proposed by {proposer}</p>}
          </>
        )}
        {schedule.preApproved && schedule.preApprovalPaused && (
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
            <p className="text-caption text-fg-secondary">Skip approval paused: {target.kind === 'action' ? 'the action' : 'the workflow'} changed.</p>
            <LoadingButton
              size="sm"
              loading={busy === 'skip'}
              disabled={busy !== null && busy !== 'skip'}
              onClick={() => void act('skip', () => call('schedules.update', { scheduleId: schedule.id, skipApproval: true }))}
            >
              Skip approval again
            </LoadingButton>
          </div>
        )}
        {ran && !ran.started && (
          <Notice tone={ran.failed ? 'failed' : 'neutral'} className="mt-1.5">
            {ran.text}
          </Notice>
        )}
        {error && (
          <Notice tone="failed" className="mt-1.5">
            {error}
          </Notice>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1 pt-0.5">
        {schedule.proposal === null && (
          <Tooltip>
            <TooltipTrigger asChild>
              <LoadingButton
                variant="ghost"
                size="sm"
                className="mr-1"
                loading={busy === 'run'}
                disabled={busy !== null && busy !== 'run'}
                onClick={() => void runNow()}
              >
                Run now<span className="sr-only">: {schedule.title}</span>
              </LoadingButton>
            </TooltipTrigger>
            <TooltipContent side="bottom" align="end" className="max-w-64">
              {skipping
                ? 'Runs it once now, as its next fire would, with Skip approval: paying, publishing, sending and deleting go ahead without asking. Its timetable stays.'
                : 'Runs it once now, as its next fire would. Its timetable stays.'}
            </TooltipContent>
          </Tooltip>
        )}
        <Switch
          aria-label={on ? `Turn off “${schedule.title}”` : `Turn on “${schedule.title}”`}
          checked={on}
          disabled={busy !== null}
          onCheckedChange={(next) => void act('switch', () => call('schedules.setOn', { scheduleId: schedule.id, on: next }))}
        />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" aria-label={`More for “${schedule.title}”`} className="ml-1 w-7 px-0" {...menu.trigger}>
              <Ellipsis strokeWidth={1.75} aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" instant={menu.instant} {...menu.content}>
            <DropdownMenuItem onSelect={() => onEdit(schedule, menu.instant)}>
              <Pencil strokeWidth={1.75} aria-hidden />
              Edit
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-status-failed [&_svg]:text-status-failed" onSelect={() => setConfirming(true)}>
              <Trash2 strokeWidth={1.75} aria-hidden />
              Remove
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogTitle>Remove “{schedule.title}”?</AlertDialogTitle>
          <AlertDialogDescription>It stops firing. Runs it already started stay in History.</AlertDialogDescription>
          <div className="mt-6 flex justify-end gap-2">
            <AlertDialogCancel asChild>
              <Button variant="ghost">Keep it</Button>
            </AlertDialogCancel>
            <AlertDialogAction asChild>
              <Button
                className="text-status-failed"
                onClick={() =>
                  void act('remove', async () => {
                    await call('schedules.remove', { scheduleId: schedule.id });
                    return null;
                  })
                }
              >
                <Trash2 strokeWidth={1.75} aria-hidden />
                Remove
              </Button>
            </AlertDialogAction>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </li>
  );
}
