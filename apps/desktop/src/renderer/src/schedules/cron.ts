/**
 * The schedule form's presets, each stored as a 5-field cron, and a cron read back as words ("every weekday at 09:00").
 * Wording and composition only: the orchestrator checks the cron and works out the fire times (`schedules.preview`).
 */

export type Preset = 'minutes' | 'hourly' | 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'cron';

export const presets: Array<{ value: Preset; label: string }> = [
  { value: 'minutes', label: 'Every few minutes' },
  { value: 'hourly', label: 'Every hour' },
  { value: 'daily', label: 'Every day' },
  { value: 'weekdays', label: 'Every weekday' },
  { value: 'weekly', label: 'Every week, on some days' },
  { value: 'monthly', label: 'Every month' },
  { value: 'cron', label: 'Custom (cron)' },
];

/** What the form edits. Numbers stay text while typed. */
export interface When {
  preset: Preset;
  /** Every N minutes. */
  every: string;
  /** Minutes past the hour, for hourly. */
  minute: string;
  /** "HH:MM", 24-hour, from the time input. */
  time: string;
  /** Days of the week, 0 = Sunday. */
  days: number[];
  dayOfMonth: string;
  cron: string;
}

export const defaultWhen = (): When => ({ preset: 'daily', every: '15', minute: '0', time: '09:00', days: [1], dayOfMonth: '1', cron: '0 9 * * *' });

const whole = (text: string, min: number, max: number): number | null => {
  if (!/^\d{1,2}$/.test(text.trim())) return null;
  const value = Number(text);
  return value >= min && value <= max ? value : null;
};

const clock = (time: string): [number, number] | null => {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!match) return null;
  const [h, m] = [Number(match[1]), Number(match[2])];
  return h <= 23 && m <= 59 ? [h, m] : null;
};

/** The preset's own problem, before the cron is checked, or null. */
export function whenError(when: When): string | null {
  switch (when.preset) {
    case 'minutes':
      return whole(when.every, 1, 59) === null ? 'Enter a number of minutes from 1 to 59.' : null;
    case 'hourly':
      return whole(when.minute, 0, 59) === null ? 'Enter the minutes past the hour, from 0 to 59.' : null;
    case 'weekly':
      if (when.days.length === 0) return 'Pick at least one day.';
      return clock(when.time) ? null : 'Enter a time, such as 09:00.';
    case 'monthly':
      if (whole(when.dayOfMonth, 1, 31) === null) return 'Enter a day of the month, from 1 to 31.';
      return clock(when.time) ? null : 'Enter a time, such as 09:00.';
    case 'daily':
    case 'weekdays':
      return clock(when.time) ? null : 'Enter a time, such as 09:00.';
    case 'cron':
      return when.cron.trim() ? null : 'Enter a cron expression, such as 0 9 * * 1-5.';
  }
}

/** The cron a preset stands for. Call `whenError` first; an incomplete preset gives an empty string. */
export function toCron(when: When): string {
  if (whenError(when)) return when.preset === 'cron' ? when.cron.trim() : '';
  const [h, m] = clock(when.time) ?? [0, 0];
  switch (when.preset) {
    case 'minutes': {
      const every = Number(when.every);
      return every === 1 ? '* * * * *' : `*/${every} * * * *`;
    }
    case 'hourly':
      return `${Number(when.minute)} * * * *`;
    case 'daily':
      return `${m} ${h} * * *`;
    case 'weekdays':
      return `${m} ${h} * * 1-5`;
    case 'weekly':
      return `${m} ${h} * * ${[...when.days].sort((a, b) => a - b).join(',')}`;
    case 'monthly':
      return `${m} ${h} ${Number(when.dayOfMonth)} * *`;
    case 'cron':
      return when.cron.trim().replace(/\s+/g, ' ');
  }
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Reads a cron back into its preset, for Edit; anything else stays a custom cron. */
export function fromCron(cron: string): When {
  const text = cron.trim().replace(/\s+/g, ' ');
  const base = { ...defaultWhen(), cron: text };
  let match: RegExpExecArray | null;
  if (text === '* * * * *') return { ...base, preset: 'minutes', every: '1' };
  if ((match = /^\*\/(\d{1,2}) \* \* \* \*$/.exec(text))) return { ...base, preset: 'minutes', every: match[1]! };
  if ((match = /^(\d{1,2}) \* \* \* \*$/.exec(text))) return { ...base, preset: 'hourly', minute: match[1]! };
  const timed = /^(\d{1,2}) (\d{1,2}) (\S+) \* (\S+)$/.exec(text);
  if (timed) {
    const [, m, h, dom, dow] = timed as unknown as [string, string, string, string, string];
    if (Number(m) > 59 || Number(h) > 23) return { ...base, preset: 'cron' };
    const time = `${pad(Number(h))}:${pad(Number(m))}`;
    if (dom === '*' && dow === '*') return { ...base, preset: 'daily', time };
    if (dom === '*' && dow === '1-5') return { ...base, preset: 'weekdays', time };
    if (dom === '*' && /^[0-7](,[0-7])*$/.test(dow)) {
      const days = [...new Set(dow.split(',').map((d) => Number(d) % 7))];
      return { ...base, preset: 'weekly', time, days };
    }
    if (dow === '*' && /^\d{1,2}$/.test(dom) && Number(dom) >= 1 && Number(dom) <= 31) return { ...base, preset: 'monthly', time, dayOfMonth: dom };
  }
  return { ...base, preset: 'cron' };
}

// ---- Words ----

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
const weekdayFormat = new Intl.DateTimeFormat(undefined, { weekday: 'long' });
const ordinal = new Intl.PluralRules('en-US', { type: 'ordinal' });
const suffixes: Record<string, string> = { one: 'st', two: 'nd', few: 'rd', other: 'th' };

/** 4 January 2026 was a Sunday. */
export const dayName = (day: number) => weekdayFormat.format(new Date(2026, 0, 4 + (day % 7)));
export const formatClock = (h: number, m: number) => timeFormat.format(new Date(2026, 0, 4, h, m));
const nth = (n: number) => `${n}${suffixes[ordinal.select(n)] ?? 'th'}`;

function list(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

/** "every weekday at 09:00", for any cron the presets make. Null for other crons, which show as they are. */
export function describeCron(cron: string): string | null {
  const when = fromCron(cron);
  const [h, m] = clock(when.time) ?? [0, 0];
  const at = formatClock(h, m);
  switch (when.preset) {
    case 'minutes':
      return when.every === '1' ? 'every minute' : `every ${Number(when.every)} minutes`;
    case 'hourly':
      return Number(when.minute) === 0 ? 'every hour, on the hour' : `every hour, at ${Number(when.minute)} minutes past`;
    case 'daily':
      return `every day at ${at}`;
    case 'weekdays':
      return `every weekday at ${at}`;
    case 'weekly': {
      const days = [...when.days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
      if (days.length === 7) return `every day at ${at}`;
      return `every ${list(days.map(dayName))} at ${at}`;
    }
    case 'monthly':
      return `on the ${nth(Number(when.dayOfMonth))} of every month at ${at}`;
    case 'cron':
      return null;
  }
}
