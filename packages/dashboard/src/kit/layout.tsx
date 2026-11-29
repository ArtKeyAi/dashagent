import { cn } from '@dashagent/ui';
import { Children, type ReactNode } from 'react';

/**
 * Layout parts for dashboard pages. Every class here is a fixed string (the CSS is compiled ahead of time), so sizes
 * and gaps are picked from DESIGN.md's 4px grid through props, never built from numbers.
 */

/** One page of a dashboard: its title, a line on what it's for, its actions (one primary at most) and its content. */
export function Page({
  title,
  description,
  actions,
  children,
  className,
}: {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    // M6d: the bottom keeps room for the RunPanel (it sets `--run-panel-space`), so it never covers the last row.
    <div className={cn('mx-auto w-full max-w-[1400px] px-6 pt-5 pb-[max(48px,var(--run-panel-space,0px))]', className)}>
      {(title || actions) && (
        <header className="mb-6 flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div className="min-w-0 flex-1 basis-80">
            {title && <h1 className="text-title text-balance text-fg [overflow-wrap:break-word]">{title}</h1>}
            {description && (
              <p className="mt-1 max-w-[640px] text-body text-pretty text-fg-secondary [overflow-wrap:break-word]">{description}</p>
            )}
          </div>
          {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className="flex flex-col gap-8">{children}</div>
    </div>
  );
}

const gaps = {
  0: 'gap-0',
  1: 'gap-1',
  2: 'gap-2',
  3: 'gap-3',
  4: 'gap-4',
  6: 'gap-6',
  8: 'gap-8',
  12: 'gap-12',
} as const;

const aligns = { start: 'items-start', center: 'items-center', end: 'items-end', baseline: 'items-baseline', stretch: 'items-stretch' } as const;
const justifies = { start: 'justify-start', center: 'justify-center', end: 'justify-end', between: 'justify-between' } as const;

/** Children in a column (or a row), a fixed step apart: 1 is 4px, 4 is 16px, 8 is 32px. */
export function Stack({
  direction = 'column',
  gap = 4,
  align,
  justify,
  wrap = false,
  children,
  className,
}: {
  direction?: 'column' | 'row';
  gap?: keyof typeof gaps;
  align?: keyof typeof aligns;
  justify?: keyof typeof justifies;
  wrap?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex min-w-0',
        direction === 'row' ? 'flex-row' : 'flex-col',
        gaps[gap],
        align && aligns[align],
        justify && justifies[justify],
        wrap && 'flex-wrap',
        className,
      )}
    >
      {children}
    </div>
  );
}

const columnClasses = {
  1: 'grid-cols-1',
  2: 'grid-cols-1 md:grid-cols-2',
  3: 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3',
  4: 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-4',
  /** A wide main column and a narrower side column, stacked on small widths. */
  'main-aside': 'grid-cols-1 lg:grid-cols-[minmax(0,5fr)_minmax(0,3fr)]',
  /** A narrow list beside a wide detail, for list-and-details pages. */
  'aside-main': 'grid-cols-1 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]',
} as const;

/**
 * Equal columns that fold to one on narrow frames, `main-aside` for a wide column beside a narrow one, or
 * `aside-main` for a list beside its details.
 */
export function Grid({
  columns = 2,
  gap = 6,
  children,
  className,
}: {
  columns?: keyof typeof columnClasses;
  gap?: keyof typeof gaps;
  children: ReactNode;
  className?: string;
}) {
  return <div className={cn('grid min-w-0 items-start', columnClasses[columns], gaps[gap], className)}>{children}</div>;
}

/**
 * A titled part of a page. `card` draws it as a panel (1px border, 8px corners), for things you act on as a unit;
 * cards never nest, so a card's content stays flat.
 */
export function Section({
  title,
  description,
  count,
  actions,
  card = false,
  children,
  className,
}: {
  title?: ReactNode;
  description?: ReactNode;
  /** A count beside the title, such as the number of rows. */
  count?: number;
  actions?: ReactNode;
  card?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('min-w-0', card && 'rounded-md border border-border bg-bg p-4', className)}>
      {(title || actions) && (
        <header className="mb-3 flex min-h-7 flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="min-w-0">
            {title && (
              <h2 className="flex items-baseline gap-2 text-title-sm text-fg [overflow-wrap:anywhere]">
                {title}
                {count !== undefined && <span className="text-caption font-normal text-fg-tertiary tabular-nums">{count.toLocaleString()}</span>}
              </h2>
            )}
            {description && <p className="text-caption text-fg-secondary [overflow-wrap:anywhere]">{description}</p>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

const metricColumns = {
  1: 'grid-cols-1',
  2: 'grid-cols-2',
  3: 'grid-cols-1 sm:grid-cols-3',
  4: 'grid-cols-2 lg:grid-cols-4',
  5: 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-5',
} as const;

/**
 * A row of figures in one panel, divided by hairlines (not a card per figure). Up to five on a wide row; more wrap
 * into further rows of four. Each figure draws its own right and bottom hairline, and the panel clips the outer ones,
 * so a row that isn't full ends in plain background.
 */
export function Metrics({ children, className }: { children: ReactNode; className?: string }) {
  const shown = Children.toArray(children).length;
  const count = (shown > 5 ? 4 : Math.max(1, shown)) as keyof typeof metricColumns;
  return (
    <div className={cn('overflow-hidden rounded-md border border-border bg-bg', className)}>
      <div className={cn('-mr-px -mb-px grid *:border-r *:border-b *:border-border', metricColumns[count])}>{children}</div>
    </div>
  );
}

/**
 * One figure: what it counts, the value, and an optional line under it (a period, a change) and a small trend
 * (`<Sparkline>`). Values use the font's own figures; format them before passing them in.
 */
export function Metric({
  label,
  value,
  hint,
  trend,
  className,
}: {
  label: ReactNode;
  value: ReactNode;
  hint?: ReactNode;
  trend?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex min-w-0 flex-col bg-bg px-4 py-3', className)}>
      <span className="truncate text-label text-fg-secondary">{label}</span>
      {/* A figure is never cut: in a narrow cell the trend moves under it instead. */}
      <div className="mt-1 flex min-w-0 flex-wrap items-end justify-between gap-x-3 gap-y-1">
        <span className="min-w-0 text-title whitespace-nowrap text-fg">{value}</span>
        {trend && <span className="mb-1 shrink-0">{trend}</span>}
      </div>
      {hint && <span className="mt-0.5 truncate text-caption text-fg-tertiary">{hint}</span>}
    </div>
  );
}
