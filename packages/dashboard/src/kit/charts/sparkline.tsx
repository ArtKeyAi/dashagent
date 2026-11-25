import { cn } from '@dashagent/ui';
import { defaultFormat } from './scale';

/**
 * A small trend beside a figure (`<Metric trend={…}>`): the series in grey, the latest point in full ink. No axes and
 * no hover; the figure next to it carries the value, and the label says what it shows for screen readers.
 */
export function Sparkline({
  values,
  width = 72,
  height = 24,
  label,
  format = defaultFormat,
  className,
}: {
  values: ReadonlyArray<number | null>;
  width?: number;
  height?: number;
  /** What the trend is, for example "Runs per day, last 14 days". */
  label: string;
  format?: (value: number) => string;
  className?: string;
}) {
  const known = values.map((value, index) => ({ value, index })).filter((point): point is { value: number; index: number } => point.value !== null && Number.isFinite(point.value));
  if (known.length < 2) return <span aria-hidden className={cn('inline-block', className)} style={{ width, height }} />;

  const min = Math.min(...known.map((point) => point.value));
  const max = Math.max(...known.map((point) => point.value));
  const pad = 4;
  const xAt = (index: number) => pad + (index / Math.max(1, values.length - 1)) * (width - pad * 2);
  const yAt = (value: number) => (max === min ? height / 2 : pad + (1 - (value - min) / (max - min)) * (height - pad * 2));
  const d = known.map((point, i) => `${i === 0 ? 'M' : 'L'}${xAt(point.index).toFixed(1)},${yAt(point.value).toFixed(1)}`).join('');
  const last = known.at(-1)!;
  const summary = `${label}: from ${format(known[0]!.value)} to ${format(last.value)}`;

  return (
    <svg width={width} height={height} role="img" aria-label={summary} className={cn('block overflow-visible', className)}>
      <path d={d} fill="none" stroke="var(--fg-tertiary)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={xAt(last.index)} cy={yAt(last.value)} r="2.5" fill="var(--fg)" />
    </svg>
  );
}
