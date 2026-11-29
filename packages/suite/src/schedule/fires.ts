import type { RunStatus, UsageLimits, UsageWindow } from '@dashagent/types';

/**
 * When schedules fire (M6), as pure functions. Next fire times come from a stepper (`next(from)`: the first fire
 * strictly after `from`, or null when the cron never fires again), so this package needs no cron library.
 */

export type NextFire = (from: number) => number | null;

/** A fire more than this late counts as missed (decision 3). */
export const LATE_MS = 2 * 60_000;
/** The latest missed fire runs once, this long after start or wake. */
export const CATCH_UP_MS = 60_000;
/** Missed fires are counted up to here: a one-minute schedule off for a week would be about 10,000. */
export const MISSED_CAP = 1_000;

export interface DueFires {
  /** How many fires are due (capped). */
  count: number;
  first: number | null;
  latest: number | null;
}

/**
 * The fires after `after` (exclusive) up to `now` (inclusive). Past `cap` the count stops, and `last` (the latest fire
 * at or before a time, when the cron library can tell) gives the latest without stepping through the rest.
 */
export function dueFires(next: NextFire, after: number, now: number, cap = MISSED_CAP, last?: (atOrBefore: number) => number | null): DueFires {
  let count = 0;
  let first: number | null = null;
  let latest: number | null = null;
  let at = next(after);
  while (at !== null && at <= now) {
    first ??= at;
    latest = at;
    count += 1;
    if (count >= cap) {
      const found = last?.(now) ?? null;
      if (found !== null && found <= now && found >= at) latest = found;
      break;
    }
    at = next(at);
  }
  return { count, first, latest };
}

/**
 * What to do about a schedule's due fires:
 * - `none`: nothing is due;
 * - `fire`: on time (the oldest due fire is at most `lateMs` late), so the latest runs now;
 * - `late`: fires were missed while the app was off or the computer slept: the latest runs once, after the catch-up
 *   delay, and the older ones are logged as missed.
 */
export function fireAction(due: DueFires, now: number, lateMs = LATE_MS): 'none' | 'fire' | 'late' {
  if (due.count === 0 || due.first === null) return 'none';
  return now - due.first > lateMs ? 'late' : 'fire';
}

/** The schedule's previous run, as far as a fire needs to know. */
export interface PreviousRun {
  number: number;
  status: RunStatus;
  held: { until: number | null } | null;
}

/**
 * Why a fire is skipped: the schedule's previous run is still going, waiting for you or held (no pile-up). Null when
 * it may fire.
 */
export function skipReason(previous: PreviousRun | null, timeText: (at: number) => string): string | null {
  if (!previous) return null;
  const run = `Run ${previous.number}`;
  if (previous.held) return previous.held.until ? `${run} is held until ${timeText(previous.held.until)}.` : `${run} is held until the plan limit resets.`;
  if (previous.status === 'waiting') return `${run} is still waiting for you.`;
  if (previous.status === 'running') return `${run} is still going.`;
  return null;
}

/** A scheduled run held by the usage guard: until when (null: the agent gave no reset time), and the used-up windows. */
export interface UsageHold {
  until: number | null;
  windows: UsageWindow[];
}

/**
 * The usage guard's rule (decision 5): hold while any plan window is used up (100 %) and its reset is still ahead.
 * `until` is the latest such reset, or null when a used-up window has none. No reading holds nothing.
 */
export function usageHold(reading: UsageLimits | null, now: number): UsageHold | null {
  const windows = (reading?.windows ?? []).filter((window) => window.usedPercent >= 100 && (window.resetsAt === null || window.resetsAt > now));
  if (windows.length === 0) return null;
  const until = windows.some((window) => window.resetsAt === null) ? null : Math.max(...windows.map((window) => window.resetsAt ?? 0));
  return { until, windows };
}
