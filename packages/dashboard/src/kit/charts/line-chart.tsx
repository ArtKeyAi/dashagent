import { cn } from '@halfdesk/ui';
import { useMemo, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { ChartEmpty, ChartTable, ChartTooltip, Legend, lineStyle, MAX_LINES, toSeries, useWidth, type Series } from './parts';
import { calendarDates, defaultFormat, labelIndexes, linear, lineDomain, textWidth, timeFormat, xKind, xNumber, yNumber } from './scale';

const field = (row: unknown, key: string): unknown => (row && typeof row === 'object' ? (row as Record<string, unknown>)[key] : undefined);

export interface ChartProps<T> {
  /** The rows to plot, for example a data file's records. */
  data: readonly T[] | undefined;
  /** The field on the x axis: dates (ISO strings or epoch ms), numbers, or labels. */
  x: string;
  /** A single series: the field to plot. Its label is the field name, so prefer `series` when it shows. */
  y?: string;
  /** Several series, in order, each a field with a label (and a status `tone` when it means a state). */
  series?: Series[];
  /** The whole chart's height in px, axis labels included. Default 200. */
  height?: number;
  /** How values read on the axis and in the readout. Default: full under 10,000, then compact (12.9K). */
  format?: (value: number) => string;
  /** How x values read. Default: dates by the span shown, numbers compact, labels as they are. */
  formatX?: (value: unknown) => string;
  /** Names the chart for screen readers, such as "Backlinks per day". */
  label: string;
  /** What shows when there are no rows: what belongs here and how it fills. */
  empty?: ReactNode;
  className?: string;
}

const MARGIN = { top: 10, bottom: 24 };

/**
 * Change over time for up to four series: 2px lines, a soft wash under a single series, its last value labelled at
 * the end, and a crosshair readout on hover or with the arrow keys.
 */
export function LineChart<T>({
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
  area,
}: ChartProps<T> & { /** The soft wash under the line. Default on for a single series. */ area?: boolean }) {
  const [ref, width] = useWidth<HTMLElement>();
  const [hover, setHover] = useState<number | null>(null);
  const lines = toSeries(series, y, MAX_LINES);

  const model = useMemo(() => {
    const rows = data ?? [];
    const kind = xKind(rows.map((row) => field(row, x)));
    const points = rows
      .map((row, index) => ({ row, raw: field(row, x), at: kind === 'category' ? index : xNumber(field(row, x), kind) }))
      .filter((point) => Number.isFinite(point.at));
    if (kind !== 'category') points.sort((a, b) => a.at - b.at);
    const values = lines.map((line) => points.map((point) => yNumber(field(point.row, line.key))));
    const known = values.flat().filter((value): value is number => value !== null);
    const ticks = lineDomain(known);
    const span = points.length > 1 ? points.at(-1)!.at - points[0]!.at : 0;
    const dates = kind === 'time' ? timeFormat(span, calendarDates(rows.map((row) => field(row, x)))) : null;
    const showX = (raw: unknown, at: number, full: boolean): string => {
      if (formatX) return formatX(raw);
      if (dates) return (full ? dates.full : dates.tick).format(new Date(at));
      if (kind === 'number') return defaultFormat(at);
      return String(raw ?? '');
    };
    return { kind, points, values, known, ticks, showX };
  }, [data, x, lines.map((line) => line.key).join('|'), formatX]);

  const { kind, points, values, known, ticks, showX } = model;
  if (points.length === 0 || known.length === 0) {
    return (
      <figure ref={ref} className={cn('m-0 min-w-0', className)}>
        <ChartEmpty height={height}>{empty}</ChartEmpty>
      </figure>
    );
  }

  const single = lines.length === 1;
  const styles = lines.map(lineStyle);
  const lastValues = values.map((list) => [...list].reverse().find((value) => value !== null) ?? null);
  const endLabel = single && lastValues[0] !== null ? format(lastValues[0]!) : null;
  // A narrow range of huge values reads the same compact (10B, 10B): the axis then shows full figures.
  const tickText = new Set(ticks.map((tick) => format(tick))).size < ticks.length ? (tick: number) => tick.toLocaleString() : format;
  const left = Math.max(...ticks.map((tick) => textWidth(tickText(tick)))) + 10;
  const right = endLabel ? textWidth(endLabel) + 14 : 10;
  const plotWidth = Math.max(10, width - left - right);
  const bottom = height - MARGIN.bottom;
  const yScale = linear([ticks[0]!, ticks.at(-1)!], [bottom, MARGIN.top]);
  const first = points[0]!.at;
  const last = points.at(-1)!.at;
  const xScale =
    kind === 'category'
      ? (at: number) => left + (points.length === 1 ? plotWidth / 2 : (at / (points.length - 1)) * plotWidth)
      : linear([first, last === first ? first + 1 : last], [left, left + plotWidth]);
  const positions = points.map((point) => (points.length === 1 ? left + plotWidth / 2 : xScale(point.at)));

  const path = (list: Array<number | null>) => {
    let d = '';
    let pen = false;
    list.forEach((value, index) => {
      if (value === null) {
        pen = false;
        return;
      }
      d += `${pen ? 'L' : 'M'}${positions[index]!.toFixed(1)},${yScale(value).toFixed(1)}`;
      pen = true;
    });
    return d;
  };

  const washFor = (list: Array<number | null>) => {
    const indexes = list.map((value, index) => (value === null ? -1 : index)).filter((index) => index >= 0);
    if (indexes.length < 2 || indexes.length !== list.length) return null;
    const base = yScale(Math.max(ticks[0]!, Math.min(0, ticks.at(-1)!)));
    return `${path(list)}L${positions.at(-1)!.toFixed(1)},${base}L${positions[0]!.toFixed(1)},${base}Z`;
  };

  const labelGap = Math.max(...points.map((point) => textWidth(showX(point.raw, point.at, false)))) + 16;
  const xLabels = labelIndexes(points.length, plotWidth, labelGap);

  const nearest = (px: number) => {
    let best = 0;
    positions.forEach((position, index) => {
      if (Math.abs(position - px) < Math.abs(positions[best]! - px)) best = index;
    });
    return best;
  };

  const onPointer = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    setHover(nearest(event.clientX - box.left));
  };

  const onKey = (event: KeyboardEvent<SVGSVGElement>) => {
    const lastIndex = points.length - 1;
    const step: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1 };
    if (event.key in step) setHover((current) => Math.min(lastIndex, Math.max(0, (current ?? lastIndex) + step[event.key]!)));
    else if (event.key === 'Home') setHover(0);
    else if (event.key === 'End') setHover(lastIndex);
    else if (event.key === 'Escape' && hover !== null) setHover(null);
    else return;
    event.preventDefault();
  };

  const legend = lines.map((line, index) => ({ label: line.label, ink: styles[index]!.ink, dash: styles[index]!.dash }));

  return (
    <figure ref={ref} className={cn('m-0 min-w-0', className)}>
      <Legend items={legend} kind="line" />
      <div className="relative" style={{ height }}>
        {width > 0 && (
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={label}
            tabIndex={0}
            onPointerMove={onPointer}
            onPointerLeave={() => setHover(null)}
            onKeyDown={onKey}
            onBlur={() => setHover(null)}
            className="block overflow-visible outline-offset-2 select-none"
          >
            {ticks.map((tick) => (
              <g key={tick}>
                <line x1={left} x2={left + plotWidth} y1={yScale(tick)} y2={yScale(tick)} stroke="var(--border)" strokeWidth="1" shapeRendering="crispEdges" />
                <text x={left - 8} y={yScale(tick)} dy="0.32em" textAnchor="end" className="fill-fg-tertiary text-caption tabular-nums">
                  {tickText(tick)}
                </text>
              </g>
            ))}
            {xLabels.map((index) => {
              const point = points[index]!;
              const anchor = index === 0 && xLabels.length > 1 ? 'start' : index === points.length - 1 && xLabels.length > 1 ? 'end' : 'middle';
              return (
                <text key={index} x={positions[index]} y={height - 6} textAnchor={anchor} className="fill-fg-tertiary text-caption tabular-nums">
                  {showX(point.raw, point.at, false)}
                </text>
              );
            })}
            {single && area !== false && washFor(values[0]!) && <path d={washFor(values[0]!)!} fill={styles[0]!.ink} fillOpacity="0.08" />}
            {values.map((list, index) => (
              <path
                key={lines[index]!.key}
                d={path(list)}
                fill="none"
                stroke={styles[index]!.ink}
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeDasharray={styles[index]!.dash}
              />
            ))}
            {values.map((list, index) => {
              const at = list.length - 1 - [...list].reverse().findIndex((value) => value !== null);
              const value = list[at];
              if (value === null || value === undefined || hover !== null) return null;
              return <circle key={lines[index]!.key} cx={positions[at]} cy={yScale(value)} r="4" fill={styles[index]!.ink} stroke="var(--bg)" strokeWidth="2" />;
            })}
            {endLabel && hover === null && (
              <text x={left + plotWidth + 10} y={yScale(lastValues[0]!)} dy="0.32em" className="fill-fg text-caption font-medium tabular-nums">
                {endLabel}
              </text>
            )}
            {hover !== null && (
              <g aria-hidden>
                <line x1={positions[hover]} x2={positions[hover]} y1={MARGIN.top} y2={bottom} stroke="var(--border-strong)" strokeWidth="1" shapeRendering="crispEdges" />
                {values.map((list, index) => {
                  const value = list[hover];
                  if (value === null || value === undefined) return null;
                  return <circle key={lines[index]!.key} cx={positions[hover]} cy={yScale(value)} r="4" fill={styles[index]!.ink} stroke="var(--bg)" strokeWidth="2" />;
                })}
              </g>
            )}
          </svg>
        )}
        {hover !== null && width > 0 && (
          <ChartTooltip
            x={positions[hover]!}
            left={0}
            width={width}
            title={showX(points[hover]!.raw, points[hover]!.at, true)}
            rows={lines.map((line, index) => {
              const value = values[index]![hover];
              return { label: line.label, value: value === null || value === undefined ? '–' : format(value), ink: styles[index]!.ink, dash: styles[index]!.dash, kind: 'line' };
            })}
          />
        )}
      </div>
      <ChartTable
        label={label}
        xTitle={x}
        series={lines}
        rows={points.map((point, index) => ({
          x: showX(point.raw, point.at, true),
          values: values.map((list) => (list[index] === null ? '' : format(list[index]!))),
        }))}
      />
    </figure>
  );
}
