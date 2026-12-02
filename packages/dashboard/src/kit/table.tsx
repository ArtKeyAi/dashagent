import { Button, cn, formatCount, Skeleton } from '@halfdesk/ui';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, ChevronUpIcon } from './icons';

export interface Column<T> {
  /** The row's field this column shows, unless `render` says otherwise. Also the sort key. */
  key: string;
  title: string;
  /** What the cell shows. Defaults to the row's `key` field as text. */
  render?: (row: T) => ReactNode;
  /** What the column sorts by. Defaults to the row's `key` field. */
  value?: (row: T) => string | number | boolean | null | undefined;
  /** Click the header to sort. Default true. */
  sortable?: boolean;
  /** Numbers align right, with tabular figures. */
  numeric?: boolean;
  /** A fixed width, such as `120px` or `20%`. Without one, a column keeps about 120px (80px for numbers). */
  width?: string;
  /**
   * M6d: the row buttons' column, at the table's right end and as wide as its content. It never sits over data columns:
   * a table too wide for its box scrolls sideways with it, and a fade and a › button at the edge say more is there.
   */
  sticky?: boolean;
}

type Sort = { key: string; direction: 'asc' | 'desc' };

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

function compare(a: unknown, b: unknown): number {
  const emptyA = a === null || a === undefined || a === '';
  const emptyB = b === null || b === undefined || b === '';
  if (emptyA || emptyB) return emptyA === emptyB ? 0 : emptyA ? 1 : -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b);
  return collator.compare(String(a), String(b));
}

function field<T>(row: T, key: string): unknown {
  return row && typeof row === 'object' ? (row as Record<string, unknown>)[key] : undefined;
}

/**
 * A column's least width when it has none of its own (DESIGN.md, the kit's tables): 120px for text and 80px for
 * numbers, or 96px and 72px in a box under 1000px wide (a 1024 or 1280 window), so fewer tables scroll.
 */
const leastWidth = (column: { width?: string; sticky?: boolean; numeric?: boolean }, compact: boolean) =>
  column.width || column.sticky ? undefined : column.numeric ? (compact ? 72 : 80) : compact ? 96 : 120;
const COMPACT_BELOW = 1000;
/** A value that can't break between words (a URL, an email, a path) and is too long to sit in a cell whole. */
const unbreakable = (text: string | undefined) => text !== undefined && text.length > 24 && !/\s/.test(text);

/**
 * What a text cell's tooltip shows: the column's `value` when it's text, else the row's field when it's text or a number.
 * A sort key that isn't text (a timestamp) is no tooltip.
 */
function textOf<T>(column: Column<T>, row: T): string | undefined {
  const value = column.value ? column.value(row) : field(row, column.key);
  if (typeof value === 'string') return value || undefined;
  return !column.value && typeof value === 'number' ? value.toLocaleString() : undefined;
}

/**
 * The box's width, and whether columns are hidden to its right or left. Read in the next frame, never inside the
 * observer's own callback: a state change there resizes the table again within the frame, which Chromium reports as a
 * "ResizeObserver loop" error.
 */
function useScrollBox() {
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState({ width: 0, right: false, left: false });
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    let frame = 0;
    const read = () => {
      const width = element.clientWidth;
      const right = element.scrollWidth - width - element.scrollLeft > 1;
      const left = element.scrollLeft > 1;
      setState((current) => (current.width === width && current.right === right && current.left === left ? current : { width, right, left }));
    };
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(read);
    };
    read();
    element.addEventListener('scroll', update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(element);
    if (element.firstElementChild) observer.observe(element.firstElementChild);
    return () => {
      cancelAnimationFrame(frame);
      element.removeEventListener('scroll', update);
      observer.disconnect();
    };
  }, []);
  return { box, ...state };
}

function show(value: unknown): ReactNode {
  if (value === null || value === undefined || value === '') return <span className="text-fg-tertiary">–</span>;
  if (typeof value === 'number') return value.toLocaleString();
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'string') return value;
  return JSON.stringify(value);
}

/**
 * Rows of records, full width, with sortable columns. Empty rows show `empty` (say what belongs here and how it gets
 * filled); `loading` holds the space with quiet placeholder rows so nothing jumps. M6d: text cells wrap between words
 * and clamp to two lines (a long URL or email truncates), with the whole text on hover; columns keep a least width, and
 * a table too wide for its box scrolls sideways inside it. Its edges then fade, with a › (or ‹) button that scrolls.
 */
export function Table<T>({
  rows,
  columns,
  rowKey,
  initialSort,
  empty = 'Nothing here yet.',
  loading = false,
  onRowClick,
  selectedKey,
  caption,
  minWidth,
  limit,
  className,
}: {
  rows: readonly T[] | undefined;
  columns: Column<T>[];
  /** A stable id per row, such as `(row) => row.id`. */
  rowKey: (row: T, index: number) => string;
  initialSort?: Sort;
  empty?: ReactNode;
  loading?: boolean;
  onRowClick?: (row: T) => void;
  selectedKey?: string | null;
  /** Names the table for screen readers. */
  caption?: string;
  /** Below this width (px) the table scrolls sideways instead of squeezing its columns. */
  minWidth?: number;
  /** Rows shown at first (after sorting), with "Show more" for the next as many. Default: every row. */
  limit?: number;
  className?: string;
}) {
  const [sort, setSort] = useState<Sort | null>(initialSort ?? null);
  const [shownCount, setShownCount] = useState(limit ?? Infinity);

  const sorted = useMemo(() => {
    const list = [...(rows ?? [])];
    if (!sort) return list;
    const column = columns.find((c) => c.key === sort.key);
    const value = column?.value ?? ((row: T) => field(row, sort.key));
    const sign = sort.direction === 'asc' ? 1 : -1;
    return list.sort((a, b) => sign * compare(value(a), value(b)));
  }, [rows, columns, sort]);

  const toggle = (key: string) =>
    setSort((current) =>
      current?.key !== key ? { key, direction: 'asc' } : current.direction === 'asc' ? { key, direction: 'desc' } : null,
    );

  const busy = loading && (rows?.length ?? 0) === 0;
  const visible = sorted.length > shownCount ? sorted.slice(0, shownCount) : sorted;
  const { box, width, right, left } = useScrollBox();
  const compact = width > 0 && width < COMPACT_BELOW;
  const page = (direction: 1 | -1) => {
    const element = box.current;
    if (!element) return;
    const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    element.scrollBy({ left: direction * Math.max(120, element.clientWidth * 0.8), behavior: smooth ? 'smooth' : 'auto' });
  };

  return (
    <div className={cn('min-w-0', className)}>
      <div className="relative min-w-0">
        <div ref={box} className="min-w-0 overflow-x-auto">
          <table className="w-full border-collapse text-left text-body" style={minWidth ? { minWidth } : undefined}>
            {caption && <caption className="sr-only">{caption}</caption>}
            <thead>
              <tr className="border-b border-border">
                {columns.map((column) => {
                  const active = sort?.key === column.key ? sort.direction : null;
                  const sortable = column.sortable !== false;
                  return (
                    <th
                      key={column.key}
                      scope="col"
                      style={column.width ? { width: column.width } : undefined}
                      aria-sort={active === 'asc' ? 'ascending' : active === 'desc' ? 'descending' : undefined}
                      className={cn('h-9 px-3 align-middle text-label font-medium whitespace-nowrap text-fg-secondary', (column.numeric || column.sticky) && 'text-right', column.sticky && 'w-px')}
                    >
                      {/* The least width sits on the header's content: not every engine honours min-width on a table cell. */}
                      <div style={{ minWidth: leastWidth(column, compact) }}>
                      {sortable ? (
                        <button
                          type="button"
                          onClick={() => toggle(column.key)}
                          className={cn(
                            '-mx-1 inline-flex h-7 items-center gap-1 rounded-xs px-1 transition-colors duration-120 ease-out hover:text-fg',
                            column.numeric && 'flex-row-reverse',
                            active && 'text-fg',
                          )}
                        >
                          {column.title}
                          <span aria-hidden className="relative size-3.5">
                            <ChevronUpIcon className={cn('absolute inset-0 size-3.5 transition-opacity duration-120 ease-out', active === 'asc' ? 'opacity-100' : 'opacity-0')} />
                            <ChevronDownIcon className={cn('absolute inset-0 size-3.5 transition-opacity duration-120 ease-out', active === 'desc' ? 'opacity-100' : 'opacity-0')} />
                          </span>
                        </button>
                      ) : (
                        column.title
                      )}
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {busy &&
                [0, 1, 2].map((row) => (
                  <tr key={row} aria-hidden className="h-9 border-b border-border">
                    {columns.map((column) => (
                      <td key={column.key} className="px-3">
                        <Skeleton className={cn('h-3.5', column.numeric ? 'ml-auto w-12' : 'w-3/5')} />
                      </td>
                    ))}
                  </tr>
                ))}
              {!busy && sorted.length === 0 && (
                <tr>
                  <td colSpan={columns.length} className="px-3 py-8 text-center text-body text-fg-secondary">
                    {empty}
                  </td>
                </tr>
              )}
              {visible.map((row, index) => {
                const key = rowKey(row, index);
                const selected = selectedKey === key;
                return (
                  <tr
                    key={key}
                    aria-selected={onRowClick ? selected : undefined}
                    onClick={onRowClick ? () => onRowClick(row) : undefined}
                    onKeyDown={
                      onRowClick
                        ? (event) => {
                            // The row's own keys only: Enter on a button in the row, or Space typed in a dialog opened
                            // from it (React events bubble out of portals), belongs to that element.
                            if (event.target !== event.currentTarget) return;
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault();
                              onRowClick(row);
                            }
                          }
                        : undefined
                    }
                    tabIndex={onRowClick ? 0 : undefined}
                    className={cn(
                      'group border-b border-border transition-colors duration-120 ease-out',
                      onRowClick && 'cursor-pointer hover:bg-bg-muted',
                      selected && 'bg-bg-emphasis hover:bg-bg-emphasis',
                    )}
                  >
                    {columns.map((column) => {
                      const content = column.render ? column.render(row) : show(field(row, column.key));
                      if (column.sticky) {
                        // The cell is as wide as its content (`w-px`), and a truncating label reports no least width, so a
                        // button would shrink to its icon. A box as wide as its content (up to 20rem) keeps the label.
                        return (
                          <td key={column.key} className="h-9 w-px px-3 py-2 text-right align-top whitespace-nowrap">
                            <div className="ml-auto w-max max-w-80">{content}</div>
                          </td>
                        );
                      }
                      if (column.numeric) {
                        return (
                          <td key={column.key} className="h-9 px-3 py-2 text-right align-top whitespace-nowrap tabular-nums">
                            {content}
                          </td>
                        );
                      }
                      const text = textOf(column, row);
                      return (
                        <td key={column.key} className="h-9 px-3 py-2 align-top text-fg">
                          {/* Words never break: a long one truncates, other text wraps between words and clamps. At most 24rem
                              wide, so content that doesn't wrap (a truncating span) can't stretch the column past the box. */}
                          <div title={text} className={cn('min-w-0 select-text', unbreakable(text) ? 'max-w-60 truncate' : 'line-clamp-2 max-w-96')}>
                            {content}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {/* More columns on a side: that edge fades, and its button scrolls most of a box's width. */}
        <ScrollCue side="left" shown={left} onClick={() => page(-1)} />
        <ScrollCue side="right" shown={right} onClick={() => page(1)} />
      </div>
      {limit && sorted.length > visible.length && (
        <div className="mt-2 flex items-center justify-between gap-2">
          <p className="text-caption text-fg-tertiary tabular-nums">
            {formatCount(visible.length)} of {formatCount(sorted.length)}
          </p>
          <Button variant="ghost" size="sm" onClick={() => setShownCount(visible.length + limit)}>
            Show {formatCount(Math.min(limit, sorted.length - visible.length))} more
          </Button>
        </div>
      )}
    </div>
  );
}

function ScrollCue({ side, shown, onClick }: { side: 'left' | 'right'; shown: boolean; onClick: () => void }) {
  const Icon = side === 'right' ? ChevronRightIcon : ChevronLeftIcon;
  return (
    <>
      <div
        aria-hidden
        className={cn(
          'pointer-events-none absolute inset-y-0 w-10 from-bg to-transparent transition-opacity duration-150 ease-out motion-reduce:duration-120',
          side === 'right' ? 'right-0 bg-linear-to-l' : 'left-0 bg-linear-to-r',
          shown ? 'opacity-100' : 'opacity-0',
        )}
      />
      {/* Pointer only: the keyboard scrolls the box itself, and rows' buttons are reached by Tab. */}
      <Button
        variant="secondary"
        size="sm"
        tabIndex={-1}
        aria-hidden
        title={side === 'right' ? 'More columns' : 'First columns'}
        onClick={onClick}
        className={cn(
          'absolute top-1 h-7 w-7 px-0 shadow-layer transition-opacity duration-150 ease-out motion-reduce:duration-120',
          side === 'right' ? 'right-1' : 'left-1',
          shown ? 'opacity-100' : 'pointer-events-none opacity-0',
        )}
      >
        <Icon className="size-4" />
      </Button>
    </>
  );
}
