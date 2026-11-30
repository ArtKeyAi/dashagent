import type { RunInfo, Schedule, ScheduleEvent } from '@dashagent/types';
import { formatAgo, formatCount } from '@dashagent/ui';

/**
 * Schedules in the kit (M6): the Propose form's presets, each stored as a 5-field cron, and how a schedule reads
 * ("every weekday at 09:00", "next tomorrow at 09:00"). Wording and composition only: the app checks the cron and
 * works out the fire times. The app's own schedule form (`apps/desktop`, which a package can't import) words them the
 * same way.
 */

export type Preset = 'daily' | 'weekdays' | 'weekly' | 'hourly' | 'cron';

export const presets: ReadonlyArray<{ value: Preset; label: string }> = [
  { value: 'daily', label: 'Every day' },
  { value: 'weekdays', label: 'Every weekday' },
  { value: 'weekly', label: 'Every week' },
  { value: 'hourly', label: 'Every hour' },
  { value: 'cron', label: 'Custom (cron)' },
];

/** What the form edits. Numbers stay text while typed. */
export interface When {
  preset: Preset;
  /** "HH:MM", 24-hour, for daily, weekdays and weekly. */
  time: string;
  /** A day of the week for weekly, 0 = Sunday. */
  day: number;
  /** Minutes past the hour, for hourly. */
  minute: string;
  cron: string;
}

const clock = (time: string): [number, number] | null => {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!match) return null;
  const [h, m] = [Number(match[1]), Number(match[2])];
  return h <= 23 && m <= 59 ? [h, m] : null;
};

const minuteOf = (text: string): number | null => (/^\d{1,2}$/.test(text.trim()) && Number(text) <= 59 ? Number(text) : null);
const pad = (n: number) => String(n).padStart(2, '0');

/** The preset's own problem, before the app checks the cron, or null. */
export function whenError(when: When): string | null {
  switch (when.preset) {
    case 'hourly':
      return minuteOf(when.minute) === null ? 'Enter the minutes past the hour, from 0 to 59.' : null;
    case 'cron':
      return when.cron.trim().split(/\s+/).length === 5 ? null : 'Enter a cron of five fields, such as 0 9 * * 1-5.';
    default:
      return clock(when.time) ? null : 'Enter a time, such as 09:00.';
  }
}

/** The cron a preset stands for. Call `whenError` first: an incomplete preset gives an empty string. */
export function cronOf(when: When): string {
  if (whenError(when)) return '';
  const [h, m] = clock(when.time) ?? [0, 0];
  switch (when.preset) {
    case 'daily':
      return `${m} ${h} * * *`;
    case 'weekdays':
      return `${m} ${h} * * 1-5`;
    case 'weekly':
      return `${m} ${h} * * ${when.day % 7}`;
    case 'hourly':
      return `${Number(when.minute)} * * * *`;
    case 'cron':
      return when.cron.trim().replace(/\s+/g, ' ');
  }
}

/** A cron read back into the form's preset; anything the presets don't make stays a custom cron. */
export function whenOf(cron: string): When {
  const text = cron.trim().replace(/\s+/g, ' ');
  const base: When = { preset: 'cron', time: '09:00', day: 1, minute: '0', cron: text };
  const hourly = /^(\d{1,2}) \* \* \* \*$/.exec(text);
  if (hourly && Number(hourly[1]) <= 59) return { ...base, preset: 'hourly', minute: hourly[1]! };
  const timed = /^(\d{1,2}) (\d{1,2}) \* \* (\*|1-5|[0-7])$/.exec(text);
  if (!timed || Number(timed[1]) > 59 || Number(timed[2]) > 23) return base;
  const time = `${pad(Number(timed[2]))}:${pad(Number(timed[1]))}`;
  const days = timed[3]!;
  if (days === '*') return { ...base, preset: 'daily', time };
  if (days === '1-5') return { ...base, preset: 'weekdays', time };
  return { ...base, preset: 'weekly', time, day: Number(days) % 7 };
}

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
const weekdayFormat = new Intl.DateTimeFormat(undefined, { weekday: 'long' });

/** 4 January 2026 was a Sunday. */
export const dayName = (day: number) => weekdayFormat.format(new Date(2026, 0, 4 + (day % 7)));
const formatClock = (time: string) => {
  const [h, m] = clock(time) ?? [0, 0];
  return timeFormat.format(new Date(2026, 0, 4, h, m));
};

/** "every weekday at 09:00", for any cron the presets make; null for other crons, which show as they are. */
export function describeCron(cron: string): string | null {
  const when = whenOf(cron);
  switch (when.preset) {
    case 'daily':
      return `every day at ${formatClock(when.time)}`;
    case 'weekdays':
      return `every weekday at ${formatClock(when.time)}`;
    case 'weekly':
      return `every ${dayName(when.day)} at ${formatClock(when.time)}`;
    case 'hourly':
      return Number(when.minute) === 0 ? 'every hour, on the hour' : `every hour, at ${Number(when.minute)} minutes past`;
    case 'cron':
      return null;
  }
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** "Every day at 09:00", or the cron as it is. */
export function whenText(cron: string): { text: string; custom: boolean } {
  const words = describeCron(cron);
  return words ? { text: capitalize(words), custom: false } : { text: cron, custom: true };
}

const dayTime = new Intl.DateTimeFormat(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
const dateTime = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** A fire time: "today at 09:00", "tomorrow at 09:00", "Mon 09:00" within a week, then a date. */
export function formatFire(at: number, now = Date.now()): string {
  const start = new Date(now);
  const today = new Date(start.getFullYear(), start.getMonth(), start.getDate()).getTime();
  const days = Math.floor((at - today) / 86_400_000);
  if (days === 0) return `today at ${timeFormat.format(at)}`;
  if (days === 1) return `tomorrow at ${timeFormat.format(at)}`;
  return days > 1 && days < 7 ? dayTime.format(at) : dateTime.format(at);
}

/**
 * Where a schedule stands, in a few words, and the state it carries (DESIGN.md: colour only for a state): a proposal
 * waits for you, a schedule that can't fire has failed, anything else is plain.
 */
export function scheduleState(schedule: Schedule, now = Date.now()): { label: string; tone: 'waiting' | 'failed' | null } {
  if (schedule.proposal === 'pending') return { label: 'Waiting for you to turn it on in the app', tone: 'waiting' };
  if (schedule.proposal === 'declined') return { label: 'Declined in the app', tone: null };
  if (!schedule.on) return { label: 'Off', tone: null };
  if (schedule.problem) return { label: `Can't fire: ${schedule.problem}`, tone: 'failed' };
  if (schedule.nextFireAt === null) return { label: 'On, but no date matches it', tone: null };
  return { label: `Next ${formatFire(schedule.nextFireAt, now)}`, tone: null };
}

/** What happened last, in one line, with the run's number when it's known. Null before the first fire. */
export function lastText(schedule: Schedule, runs?: readonly RunInfo[] | null, now = Date.now()): string | null {
  const last = schedule.events.at(-1);
  return last ? eventText(last, runs, now) : null;
}

export function eventText(event: ScheduleEvent, runs?: readonly RunInfo[] | null, now = Date.now()): string {
  const when = formatAgo(event.at, now);
  const run = event.runId ? runs?.find((item) => item.id === event.runId) : undefined;
  switch (event.kind) {
    case 'fired': {
      // A Run now (`manual`) is the user's, not the timetable's.
      const by = event.manual ? ' by you' : '';
      return run
        ? `Run ${run.number} started${by} ${when}${run.held && run.status === 'running' ? ', held' : run.status === 'waiting' ? ', waiting for you' : run.status === 'failed' ? ', failed' : ''}`
        : event.manual
          ? `Started by you ${when}`
          : `Fired ${when}`;
    }
    case 'missed':
      return `Missed ${formatCount(event.count ?? 1)} ${event.count === 1 ? 'fire' : 'fires'} while the app was off; the latest ran ${when}`;
    case 'skipped':
      return `Skipped ${when}${event.reason ? `: ${event.reason}` : ''}`;
    case 'failed':
      return `Couldn't start ${when}${event.reason ? `: ${event.reason}` : ''}`;
    case 'held':
      return `Held ${when}${event.reason ? `: ${event.reason}` : ''}`;
  }
}
