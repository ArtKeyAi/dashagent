import { formatNumber } from '../format';

/** Scales, ticks and value parsing for the kit's charts. Plain functions, no DOM. */

export type XKind = 'time' | 'number' | 'category';

const ISO_DATE = /^\d{4}-\d{2}(-\d{2})?([T ][\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/;

/** What a column of x values is: dates (ISO strings, Date objects or epoch milliseconds), numbers, or labels. */
export function xKind(values: readonly unknown[]): XKind {
  const present = values.filter((value) => value !== null && value !== undefined && value !== '');
  if (present.length === 0) return 'category';
  if (present.every((value) => value instanceof Date || (typeof value === 'string' && ISO_DATE.test(value)))) return 'time';
  if (present.every((value) => typeof value === 'number' && Number.isFinite(value))) {
    // Epoch milliseconds after 1973 read as dates.
    return present.every((value) => (value as number) > 1e11) ? 'time' : 'number';
  }
  return 'category';
}

export function xNumber(value: unknown, kind: XKind): number {
  if (kind === 'time') return value instanceof Date ? value.getTime() : typeof value === 'number' ? value : Date.parse(String(value));
  return Number(value);
}

export function yNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) ? number : null;
}

/** Round tick values covering [min, max], about `count` of them: 0, 250, 500, 750, 1,000. */
export function niceTicks(min: number, max: number, count = 4): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
  if (min === max) {
    if (min === 0) return [0, 1];
    const pad = Math.abs(min) * 0.5;
    return niceTicks(min - pad, max + pad, count);
  }
  const raw = (max - min) / count;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((s) => s >= raw) ?? 10 * magnitude;
  const start = Math.floor(min / step) * step;
  const end = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let value = start; value <= end + step / 2; value += step) ticks.push(Number(value.toPrecision(12)));
  return ticks;
}

/** The y domain for a line: starts at zero when the data sits close enough to it to be honest, else fits the data. */
export function lineDomain(values: readonly number[]): number[] {
  if (values.length === 0) return [0, 1];
  let min = Math.min(...values);
  const max = Math.max(...values);
  if (min >= 0 && min < max * 0.5) min = 0;
  return niceTicks(min, max);
}

export function barDomain(totals: readonly number[]): number[] {
  return niceTicks(Math.min(0, ...totals), Math.max(0, ...totals));
}

export function linear(domain: [number, number], range: [number, number]) {
  const [d0, d1] = domain;
  const [r0, r1] = range;
  const span = d1 - d0 || 1;
  return (value: number) => r0 + ((value - d0) / span) * (r1 - r0);
}

const DAY = 86_400_000;

/** How dates read on an axis, by the span the chart covers. */
export function timeFormat(span: number): { tick: Intl.DateTimeFormat; full: Intl.DateTimeFormat } {
  if (span <= 2 * DAY) {
    return {
      tick: new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }),
      full: new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }),
    };
  }
  if (span <= 400 * DAY) {
    return {
      tick: new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }),
      full: new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' }),
    };
  }
  return {
    tick: new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric' }),
    full: new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' }),
  };
}

/** Which of `count` evenly spaced positions get a label, so labels about `minGap` px apart never collide. */
export function labelIndexes(count: number, width: number, minGap: number): number[] {
  if (count === 0) return [];
  if (count === 1) return [0];
  const fits = Math.max(2, Math.floor(width / minGap));
  const every = Math.max(1, Math.ceil((count - 1) / (fits - 1)));
  const indexes: number[] = [];
  for (let index = 0; index < count; index += every) indexes.push(index);
  // Always label the last position: beside the one before when there's a full step of room, else instead of it.
  const last = count - 1;
  if (indexes.at(-1) !== last) {
    if (last - indexes.at(-1)! >= every) indexes.push(last);
    else if (indexes.length > 1) indexes[indexes.length - 1] = last;
  }
  return indexes;
}

export const defaultFormat = (value: number) => formatNumber(value);

/** Roughly how wide a caption-size label is, for margins. */
export const textWidth = (text: string) => text.length * 6.6 + 2;
