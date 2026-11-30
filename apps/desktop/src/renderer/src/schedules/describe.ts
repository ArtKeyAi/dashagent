import type { ActionResult, RunInfo, Schedule, ScheduleCreator, ScheduleEvent, WorkflowInfo } from '@dashagent/types';
import { formatAgo, formatCount } from '@dashagent/ui';
import { describeCron } from './cron';

/** How schedules read in the UI. Wording only: the fire times and events come from the orchestrator. */

/** "every weekday at 09:00", or the cron as it is. */
export function whenText(cron: string): { text: string; custom: boolean } {
  const words = describeCron(cron);
  return words ? { text: words, custom: false } : { text: cron, custom: true };
}

export const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const proposers: Record<Exclude<ScheduleCreator, 'you'>, string> = { dashboard: 'the dashboard', agent: 'an agent' };

/** "the dashboard", "an agent", or null for yours. */
export const proposerLabel = (by: ScheduleCreator): string | null => (by === 'you' ? null : proposers[by]);

const dayTime = new Intl.DateTimeFormat(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
const dateTime = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const fullDateTime = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const timeOnly = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });

/** A fire time: "Today 09:00", "Tomorrow 09:00", "Mon 09:00" within a week, then a date. */
export function formatFire(at: number, now = Date.now()): string {
  const start = new Date(now);
  const today = new Date(start.getFullYear(), start.getMonth(), start.getDate()).getTime();
  const days = Math.floor((at - today) / 86_400_000);
  if (days === 0) return `Today ${timeOnly.format(at)}`;
  if (days === 1) return `Tomorrow ${timeOnly.format(at)}`;
  if (days > 1 && days < 7) return dayTime.format(at);
  return new Date(at).getFullYear() === start.getFullYear() ? dateTime.format(at) : fullDateTime.format(at);
}

/** "14:05" today, else with its day. For held runs. */
export function formatUntil(at: number, now = Date.now()): string {
  const fire = formatFire(at, now);
  return fire.startsWith('Today ') ? fire.slice(6) : fire;
}

/**
 * The schedule's next fire, or why there's none: "next today", "next Thu" when the repeat already says the time, else
 * "next at 10:15 AM" or "next 12 Dec, 09:00 AM".
 */
export function nextText(schedule: Schedule, pausedAll: boolean, now = Date.now()): string {
  if (schedule.proposal === 'pending') return 'not on yet';
  if (schedule.proposal === 'declined') return 'declined';
  if (!schedule.on) return 'off';
  if (pausedAll) return 'paused with every schedule';
  if (schedule.nextFireAt === null) return 'never fires: no date matches it';
  const at = schedule.nextFireAt;
  const time = timeOnly.format(at);
  const fire = formatFire(at, now);
  const raw = fire.endsWith(time) ? fire.slice(0, -time.length).trim().replace(/,$/, '') : null;
  const day = raw === 'Today' || raw === 'Tomorrow' ? raw.toLowerCase() : raw;
  const words = whenText(schedule.cron);
  // The repeat already says the time ("every day at 09:00"): the day is enough.
  if (day && !words.custom && words.text.endsWith(time)) return `next ${day}`;
  if (day === 'today') return `next at ${time}`;
  return day ? `next ${day} at ${time}` : `next ${fire}`;
}

/** What happened last, in one line, with the run's state when it's known. */
export function lastText(schedule: Schedule, runs?: RunInfo[] | null, now = Date.now()): string | null {
  const last = schedule.events.at(-1);
  if (!last) return schedule.proposal === null && schedule.on ? 'Hasn’t fired yet' : null;
  return eventText(last, runs, now);
}

export function eventText(event: ScheduleEvent, runs?: RunInfo[] | null, now = Date.now()): string {
  const when = formatAgo(event.at, now);
  const run = event.runId ? runs?.find((r) => r.id === event.runId) : undefined;
  const state = run ? (run.held ? 'held' : run.status === 'waiting' ? 'waiting for you' : run.status === 'running' ? 'running' : null) : null;
  switch (event.kind) {
    case 'fired': {
      // A Run now (`manual`) is yours, not the timetable's.
      const by = event.manual ? ' by you' : '';
      if (run) return `Run ${run.number} started${by} ${when}${state ? ` · ${state}` : ''}`;
      return event.manual ? `Started by you ${when}` : `Fired ${when}`;
    }
    case 'missed':
      return `Missed ${formatCount(event.count ?? 1)} ${event.count === 1 ? 'fire' : 'fires'} while Dashagent was off; the latest ran ${when}`;
    case 'skipped':
      return `Skipped ${when}${event.reason ? `: ${event.reason}` : ''}`;
    case 'failed':
      return `Couldn’t start ${when}${event.reason ? `: ${event.reason}` : ''}`;
    case 'held':
      return `Held ${when}${event.reason ? `: ${event.reason}` : ''}`;
  }
}

/** What Run now started, in one line: "Started run 4.", held for the plan limit, or a quick action's result line. */
export function runNowText(result: ActionResult, now = Date.now()): string {
  if (result.kind === 'quick') return result.summary ? `Done: ${result.summary}` : 'Done.';
  const { number, held } = result.run;
  if (!held) return `Started run ${number}.`;
  return `Started run ${number}. It’s held until ${held.until ? formatUntil(held.until, now) : 'the plan limit resets'}.`;
}

/** The workflow's title, or its id when the suite no longer has it. */
export function workflowTitle(id: string, workflows: WorkflowInfo[] | null | undefined): string {
  return workflows?.find((w) => w.id === id)?.title ?? (id === 'default' ? 'Default workflow' : id);
}

/** True when the row should carry a state: a failed fire, a proposal or a paused Skip approval wait for the user. */
export function scheduleTone(schedule: Schedule): 'failed' | 'waiting' | null {
  if (schedule.on && schedule.problem) return 'failed';
  if (schedule.proposal === 'pending') return 'waiting';
  if (schedule.preApproved && schedule.preApprovalPaused) return 'waiting';
  return null;
}

/** Sort order: proposals and problems first (they wait for you), declined proposals last. */
export function scheduleRank(schedule: Schedule): number {
  if (schedule.proposal === 'pending') return 0;
  if (schedule.on && schedule.problem) return 1;
  if (schedule.preApproved && schedule.preApprovalPaused) return 2;
  if (schedule.proposal === 'declined') return 4;
  return 3;
}
