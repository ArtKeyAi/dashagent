import { cn } from '@dashagent/ui';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

/**
 * What the kit's charts share. DESIGN.md is near-monochrome, so series are told apart by ink (near-black and grey),
 * by dash, by a legend and by direct labels, never by hue; the status hues mark series that mean a state.
 */

export type Tone = 'neutral' | 'running' | 'waiting' | 'failed' | 'idle';

export interface Series {
  /** The row field holding this series' values. */
  key: string;
  label: string;
  /** A status hue, for a series that means a state (failed runs in red). Default neutral. */
  tone?: Tone;
}

const toneInk: Record<Exclude<Tone, 'neutral'>, string> = {
  running: 'var(--status-running)',
  waiting: 'var(--status-waiting)',
  failed: 'var(--status-failed)',
  idle: 'var(--status-idle)',
};

/** Neutral lines: near-black, then grey, then both again dashed. At most four. */
const lineInks = [
  { ink: 'var(--fg)', dash: undefined },
  { ink: 'var(--fg-tertiary)', dash: undefined },
  { ink: 'var(--fg)', dash: '5 4' },
  { ink: 'var(--fg-tertiary)', dash: '5 4' },
];

/** Neutral bars: grey, then a lighter grey. At most three per stack. */
const barInks = ['var(--fg-tertiary)', 'var(--fg-disabled)', 'var(--border-strong)'];

export const MAX_LINES = lineInks.length;
export const MAX_BARS = barInks.length;

const isNeutral = (series: Series) => !series.tone || series.tone === 'neutral';

/** A series' place among the neutral ones, so status-toned series don't use up the neutral inks. */
const neutralIndex = (all: readonly Series[], index: number) => all.slice(0, index).filter(isNeutral).length;

export function lineStyle(series: Series, index: number, all: readonly Series[]): { ink: string; dash: string | undefined } {
  const neutral = lineInks[neutralIndex(all, index) % lineInks.length]!;
  return isNeutral(series) ? neutral : { ink: toneInk[series.tone as Exclude<Tone, 'neutral'>], dash: lineInks[index % lineInks.length]!.dash };
}

export function barInk(series: Series, index: number, all: readonly Series[]): string {
  return isNeutral(series) ? barInks[neutralIndex(all, index) % barInks.length]! : toneInk[series.tone as Exclude<Tone, 'neutral'>];
}

/** A single `y` key or a list of series, capped (more series than inks can't be told apart: use small multiples). */
export function toSeries(series: Series[] | undefined, y: string | undefined, max: number): Series[] {
  const list = series ?? (y ? [{ key: y, label: y }] : []);
  if (list.length > max) console.warn(`[dashboard] A chart shows at most ${max} series; the rest are left out. Split it into several charts.`);
  return list.slice(0, max);
}

/** The width of the box a chart fills, measured; 0 until measured, while the height is already reserved. */
export function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    setWidth(element.clientWidth);
    const observer = new ResizeObserver(([entry]) => entry && setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/** For two or more series: what each line or bar is, keyed like the mark (a stroke for lines, a block for bars). */
export function Legend({ items, kind }: { items: Array<{ label: string; ink: string; dash?: string }>; kind: 'line' | 'bar' }) {
  if (items.length < 2) return null;
  return (
    <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-caption text-fg-secondary">
      {items.map((item) => (
        <li key={item.label} className="flex min-w-0 items-center gap-1.5">
          <svg aria-hidden width="14" height="10" className="shrink-0">
            {kind === 'line' ? (
              <line x1="1" x2="13" y1="5" y2="5" stroke={item.ink} strokeWidth="2" strokeLinecap="round" strokeDasharray={item.dash} />
            ) : (
              <rect x="2" y="1" width="10" height="8" rx="2" fill={item.ink} />
            )}
          </svg>
          <span className="truncate">{item.label}</span>
        </li>
      ))}
    </ul>
  );
}

/** The hover readout: the x value, then each series' value (strong) and name (secondary), keyed by its mark. */
export function ChartTooltip({
  x,
  left,
  width,
  title,
  rows,
}: {
  x: number;
  left: number;
  width: number;
  title: string;
  rows: Array<{ label: string; value: string; ink: string; dash?: string; kind: 'line' | 'bar' }>;
}) {
  // Beside the crosshair, flipped to its left near the right edge.
  const flip = x + left > width - 180;
  return (
    <div
      role="presentation"
      className="pointer-events-none absolute top-0 z-10 max-w-56 min-w-32 rounded-sm border border-border bg-bg px-2.5 py-2 text-caption shadow-layer"
      style={{ left: left + x, transform: flip ? 'translateX(calc(-100% - 12px))' : 'translateX(12px)' }}
    >
      <p className="mb-1 truncate text-fg-tertiary">{title}</p>
      <ul className="flex flex-col gap-0.5">
        {rows.map((row) => (
          <li key={row.label} className="flex min-w-0 items-center gap-2">
            <svg aria-hidden width="10" height="8" className="shrink-0">
              {row.kind === 'line' ? (
                <line x1="1" x2="9" y1="4" y2="4" stroke={row.ink} strokeWidth="2" strokeLinecap="round" strokeDasharray={row.dash ? '3 2' : undefined} />
              ) : (
                <rect x="1" y="0" width="8" height="8" rx="2" fill={row.ink} />
              )}
            </svg>
            <span className="font-medium text-fg tabular-nums">{row.value}</span>
            {rows.length > 1 && <span className="min-w-0 truncate text-fg-secondary">{row.label}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The chart's table twin, for screen readers: every value the chart draws. */
export function ChartTable({ label, xTitle, series, rows }: { label: string; xTitle: string; series: Series[]; rows: Array<{ x: string; values: string[] }> }) {
  // The wrapper is the 1px clipped box: a table ignores `width`, so `sr-only` on the table itself would still widen
  // the page by its columns (365 points, say).
  return (
    <div className="sr-only">
      <table>
        <caption>{label}</caption>
        <thead>
          <tr>
            <th scope="col">{xTitle}</th>
            {series.map((s) => (
              <th key={s.key} scope="col">
                {s.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>
              <th scope="row">{row.x}</th>
              {row.values.map((value, i) => (
                <td key={i}>{value}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Where a chart has no data yet: the same height, so nothing jumps when it fills. */
export function ChartEmpty({ height, children }: { height: number; children: ReactNode }) {
  return (
    <div
      className={cn('flex items-center justify-center rounded-sm bg-bg-subtle px-4 text-center text-caption text-balance text-fg-tertiary')}
      style={{ height }}
    >
      {children}
    </div>
  );
}
