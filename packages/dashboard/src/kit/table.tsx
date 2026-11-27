import { Button, cn, formatCount, Skeleton } from '@dashagent/ui';
import { useMemo, useState, type ReactNode } from 'react';
import { ChevronDownIcon, ChevronUpIcon } from './icons';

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
  /** A fixed width, such as `120px` or `20%`. */
  width?: string;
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

function show(value: unknown): ReactNode {
  if (value === null || value === undefined || value === '') return <span className="text-fg-tertiary">–</span>;
  if (typeof value === 'number') return value.toLocaleString();
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'string') return value;
  return JSON.stringify(value);
}

/**
 * Rows of records, full width, with sortable columns. Empty rows show `empty` (say what belongs here and how it gets
 * filled); `loading` holds the space with quiet placeholder rows so nothing jumps.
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

  return (
    <div className={cn('min-w-0 overflow-x-auto', className)}>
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
                  className={cn('h-9 px-3 align-middle text-label font-medium whitespace-nowrap text-fg-secondary', column.numeric && 'text-right')}
                >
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
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          onRowClick(row);
                        }
                      }
                    : undefined
                }
                tabIndex={onRowClick ? 0 : undefined}
                className={cn(
                  'border-b border-border transition-colors duration-120 ease-out',
                  onRowClick && 'cursor-pointer hover:bg-bg-muted',
                  selected && 'bg-bg-emphasis hover:bg-bg-emphasis',
                )}
              >
                {columns.map((column) => (
                  <td key={column.key} className={cn('h-9 px-3 py-2 align-top', column.numeric ? 'text-right whitespace-nowrap tabular-nums' : 'text-fg')}>
                    {column.numeric ? (
                      column.render ? column.render(row) : show(field(row, column.key))
                    ) : (
                      <div className="line-clamp-2 min-w-0 select-text [overflow-wrap:anywhere]">
                        {column.render ? column.render(row) : show(field(row, column.key))}
                      </div>
                    )}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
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
