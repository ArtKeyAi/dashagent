import { Cron } from 'croner';

/**
 * croner 11 as a pure next-fire calculator (M6 spike §1): no callback, so it arms no timer; our one timer fires. Always
 * with the schedule's own zone; 5-part only, like the form; `no-wildcard` so "at 02:00" runs once on a fall-back night.
 */

export interface CronTimes {
  /** The first fire strictly after `from` (croner's `nextRun` is exclusive), or null when it never fires again. */
  next(from: number): number | null;
  /** The latest fire at or before `atOrBefore`, or null. */
  last(atOrBefore: number): number | null;
}

export function cronOf(pattern: string, timezone: string): CronTimes {
  const job = new Cron(pattern, { timezone, mode: '5-part', fixedTimeRule: 'no-wildcard' });
  return {
    next: (from) => job.nextRun(new Date(from))?.getTime() ?? null,
    last: (atOrBefore) => job.previousRuns(1, new Date(atOrBefore))[0]?.getTime() ?? null,
  };
}

/** The system's IANA zone, kept with a schedule when it's made. */
export const systemZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** Why a cron or zone doesn't work, or null. Pattern errors throw in the constructor, zone errors at `nextRun`. */
export function cronProblem(pattern: string, timezone: string, now = Date.now()): string | null {
  try {
    cronOf(pattern, timezone).next(now);
    return null;
  } catch (error) {
    return (error as Error).message.replace(/^\w*Error:\s*/, '');
  }
}

/** The next `count` fire times, for the form. */
export function previewFires(pattern: string, timezone: string, count: number, now = Date.now()): number[] {
  const times = cronOf(pattern, timezone);
  const fires: number[] = [];
  for (let at = times.next(now); at !== null && fires.length < count; at = times.next(at)) fires.push(at);
  return fires;
}
