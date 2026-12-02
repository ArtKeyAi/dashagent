import { cn } from '@halfdesk/ui';
import { useMemo, useState, type KeyboardEvent } from 'react';
import type { ChartProps } from './line-chart';
import { barInk, ChartEmpty, ChartTable, ChartTooltip, Legend, MAX_BARS, toSeries, useWidth } from './parts';
import { barDomain, calendarDates, defaultFormat, labelIndexes, linear, textWidth, timeFormat, xKind, xNumber, yNumber } from './scale';

const field = (row: unknown, key: string): unknown => (row && typeof row === 'object' ? (row as Record<string, unknown>)[key] : undefined);

const MARGIN = { top: 10, bottom: 24 };
const GAP = 2;
const RADIUS = 4;

/** A column from `base` up to `top`, its data end rounded and its baseline end square. */
function column(x: number, width: number, top: number, base: number, rounded: boolean): string {
  const height = base - top;
  if (height <= 0) return '';
  const r = rounded ? Math.min(RADIUS, width / 2, height) : 0;
  return `M${x},${base}V${top + r}${r ? `Q${x},${top} ${x + r},${top}` : ''}H${x + width - r}${r ? `Q${x + width},${top} ${x + width},${top + r}` : ''}V${base}Z`;
}

/**
 * Amounts per period or category: thin columns (24px at most) from one baseline, up to three series stacked with a
 * 2px gap. Hover or arrow keys read a column out. Values are counts or amounts, so they start at zero.
 */
export function BarChart<T>({
  data,
  x,
  y,
  series,
  height = 200,
  format = defaultFormat,
  formatX,
  label,
  empty = 'No data to chart yet.',
  className,
}: ChartProps<T>) {
  const [ref, width] = useWidth<HTMLElement>();
  const [hover, setHover] = useState<number | null>(null);
  const bars = toSeries(series, y, MAX_BARS);

  const model = useMemo(() => {
    const rows = [...(data ?? [])];
    const kind = xKind(rows.map((row) => field(row, x)));
    if (kind !== 'category') rows.sort((a, b) => xNumber(field(a, x), kind) - xNumber(field(b, x), kind));
    const values = rows.map((row) => bars.map((bar) => Math.max(0, yNumber(field(row, bar.key)) ?? 0)));
    const totals = values.map((list) => list.reduce((total, value) => total + value, 0));
    const ticks = barDomain(totals);
    const span = rows.length > 1 && kind === 'time' ? xNumber(field(rows.at(-1), x), kind) - xNumber(field(rows[0], x), kind) : 0;
    const dates = kind === 'time' ? timeFormat(span, calendarDates(rows.map((row) => field(row, x)))) : null;
    const showX = (raw: unknown, full: boolean): string => {
      if (formatX) return formatX(raw);
      if (dates) return (full ? dates.full : dates.tick).format(new Date(xNumber(raw, 'time')));
      if (kind === 'number') return defaultFormat(Number(raw));
      return String(raw ?? '');
    };
    return { rows, values, totals, ticks, showX };
  }, [data, x, bars.map((bar) => bar.key).join('|'), formatX]);

  const { rows, values, totals, ticks, showX } = model;
  const inks = bars.map(barInk);

  if (rows.length === 0) {
    return (
      <figure ref={ref} className={cn('m-0 min-w-0', className)}>
        <ChartEmpty height={height}>{empty}</ChartEmpty>
      </figure>
    );
  }

  const left = Math.max(...ticks.map((tick) => textWidth(format(tick)))) + 10;
  const plotWidth = Math.max(10, width - left - 4);
  const bottom = height - MARGIN.bottom;
  const yScale = linear([ticks[0]!, ticks.at(-1)!], [bottom, MARGIN.top]);
  const band = plotWidth / rows.length;
  const barWidth = Math.max(2, Math.min(24, band * 0.62));
  const center = (index: number) => left + band * index + band / 2;
  const labelGap = Math.max(...rows.map((row) => textWidth(showX(field(row, x), false)))) + 16;
  const xLabels = labelIndexes(rows.length, plotWidth, labelGap);

  const onKey = (event: KeyboardEvent<SVGSVGElement>) => {
    const last = rows.length - 1;
    const step: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1 };
    if (event.key in step) setHover((current) => Math.min(last, Math.max(0, (current ?? last) + step[event.key]!)));
    else if (event.key === 'Home') setHover(0);
    else if (event.key === 'End') setHover(last);
    else if (event.key === 'Escape' && hover !== null) setHover(null);
    else return;
    event.preventDefault();
  };

  return (
    <figure ref={ref} className={cn('m-0 min-w-0', className)}>
      <Legend items={bars.map((bar, index) => ({ label: bar.label, ink: inks[index]! }))} kind="bar" />
      <div className="relative" style={{ height }}>
        {width > 0 && (
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={label}
            tabIndex={0}
            onKeyDown={onKey}
            onBlur={() => setHover(null)}
            onPointerLeave={() => setHover(null)}
            className="block overflow-visible outline-offset-2 select-none"
          >
            {ticks.map((tick) => (
              <g key={tick}>
                <line x1={left} x2={left + plotWidth} y1={yScale(tick)} y2={yScale(tick)} stroke="var(--border)" strokeWidth="1" shapeRendering="crispEdges" />
                <text x={left - 8} y={yScale(tick)} dy="0.32em" textAnchor="end" className="fill-fg-tertiary text-caption tabular-nums">
                  {format(tick)}
                </text>
              </g>
            ))}
            {xLabels.map((index) => (
              <text key={index} x={center(index)} y={height - 6} textAnchor="middle" className="fill-fg-tertiary text-caption tabular-nums">
                {showX(field(rows[index], x), false)}
              </text>
            ))}
            {values.map((list, index) => {
              const x0 = center(index) - barWidth / 2;
              const topIndex = list.findLastIndex((value) => value > 0);
              let sum = 0;
              const dim = hover !== null && hover !== index;
              return (
                <g key={index} className="transition-opacity duration-120 ease-out" opacity={dim ? 0.45 : 1}>
                  {list.map((value, s) => {
                    if (value <= 0) return null;
                    const base = yScale(sum) - (sum > 0 ? GAP : 0);
                    sum += value;
                    const top = yScale(sum);
                    return <path key={bars[s]!.key} d={column(x0, barWidth, Math.min(top, base - 1), base, s === topIndex)} fill={inks[s]} />;
                  })}
                </g>
              );
            })}
            {rows.map((row, index) => (
              // The whole band is the hit target, not just the painted column.
              <rect
                key={index}
                x={left + band * index}
                y={MARGIN.top}
                width={band}
                height={bottom - MARGIN.top}
                fill="transparent"
                onPointerEnter={() => setHover(index)}
                aria-hidden
                data-x={showX(field(row, x), true)}
              />
            ))}
          </svg>
        )}
        {hover !== null && width > 0 && (
          <ChartTooltip
            x={center(hover)}
            left={0}
            width={width}
            title={showX(field(rows[hover], x), true)}
            rows={[
              ...bars.map((bar, index) => ({ label: bar.label, value: format(values[hover]![index]!), ink: inks[index]!, kind: 'bar' as const })),
              ...(bars.length > 1 ? [{ label: 'Total', value: format(totals[hover]!), ink: 'transparent', kind: 'bar' as const }] : []),
            ]}
          />
        )}
      </div>
      <ChartTable
        label={label}
        xTitle={x}
        series={bars}
        rows={rows.map((row, index) => ({ x: showX(field(row, x), true), values: values[index]!.map((value) => format(value)) }))}
      />
    </figure>
  );
}
