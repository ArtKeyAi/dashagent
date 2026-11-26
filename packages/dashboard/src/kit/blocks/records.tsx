import type { CollectionInfo, InputField, InputValue, RecordAuthor, RecordHistoryEntry, RecordRow, RecordWhere, RunInfo } from '@dashagent/types';
import { Button, formatAgo, Notice, Skeleton } from '@dashagent/ui';
import { useEffect, useRef, useState, type ReactNode, type SyntheticEvent } from 'react';
import { useCollection, usePipeline, useRecordHistory, useRuns } from '../../react/hooks';
import { runTitle } from '../format';
import { ChevronLeftIcon, ChevronRightIcon, XIcon } from '../icons';
import { Table, type Column } from '../table';

/** A field's value as a cell shows it. */
export function formatValue(value: InputValue | null | undefined, field?: InputField): string {
  if (value === null || value === undefined || value === '') return '–';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return field?.type === 'number' || !field ? value.toLocaleString() : String(value);
  // A choice is a word from a list: shown in sentence case, as the rest of the app's labels are.
  return field?.type === 'choice' ? value.charAt(0).toUpperCase() + value.slice(1) : value;
}

const authors: Record<RecordAuthor['kind'], string> = {
  step: 'A step',
  script: 'A script',
  orchestrator: 'The orchestrator',
  dashboard: 'The dashboard',
  user: 'You',
  chat: 'The chat',
};

/** Who made a change: the step or script, and the run it was part of. */
function authorText(by: RecordAuthor, runs: RunInfo[] | undefined): string {
  const who = by.kind === 'step' && by.stepId ? `The step ${by.stepId}` : by.kind === 'script' && by.stepId ? `The script ${by.stepId}` : authors[by.kind];
  if (!by.runId) return who;
  const run = runs?.find((item) => item.id === by.runId);
  return `${who}, in ${run ? runTitle(run) : 'a run'}`;
}

const stop = (event: SyntheticEvent) => event.stopPropagation();

/** How many history entries show before "Show all". */
const HISTORY_SHOWN = 12;

/** One row's changes, newest first: when, who (and in which run), and each field from → to. */
export function RecordHistory({ collection, id }: { collection: string; id: string }) {
  const history = useRecordHistory(collection, { id });
  const info = usePipeline().data?.collections.find((item) => item.name === collection);
  const runs = useRuns().data;
  const [all, setAll] = useState(false);

  if (history.error) return <Notice tone="failed">{history.error}</Notice>;
  if (!history.data) {
    return (
      <div aria-hidden className="flex flex-col gap-2">
        <Skeleton className="h-4 w-56" />
        <Skeleton className="h-4 w-40" />
      </div>
    );
  }
  if (history.data.length === 0) return <p className="text-body text-fg-secondary">No changes recorded yet.</p>;

  const entries = [...history.data].reverse();
  const shown = all ? entries : entries.slice(0, HISTORY_SHOWN);
  const fieldOf = (name: string) => info?.fields.find((field) => field.id === name);
  return (
    <div className="min-w-0">
      <ol className="flex flex-col gap-3" aria-label="Changes, newest first">
        {shown.map((entry, index) => (
          <HistoryItem key={`${entry.at}-${index}`} entry={entry} author={authorText(entry.by, runs)} fieldOf={fieldOf} />
        ))}
      </ol>
      {entries.length > HISTORY_SHOWN && (
        <Button variant="ghost" size="sm" className="-ml-2 mt-2" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${entries.length.toLocaleString()} changes`}
        </Button>
      )}
    </div>
  );
}

function HistoryItem({ entry, author, fieldOf }: { entry: RecordHistoryEntry; author: string; fieldOf: (name: string) => InputField | undefined }) {
  const what = entry.op === 'create' ? 'Created' : entry.op === 'delete' ? 'Deleted' : 'Changed';
  const changes = entry.op === 'create' ? entry.changes.filter((change) => change.to !== null) : entry.changes;
  return (
    <li className="min-w-0">
      <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-caption text-fg-secondary">
        <span className="font-medium text-fg">{what}</span>
        <span className="min-w-0 [overflow-wrap:anywhere]">{author}</span>
        <time dateTime={new Date(entry.at).toISOString()} title={new Date(entry.at).toLocaleString()} className="text-fg-tertiary tabular-nums">
          {formatAgo(entry.at)}
        </time>
      </p>
      {entry.op !== 'delete' && changes.length > 0 && (
        <dl className="mt-1 grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-caption">
          {changes.map((change) => {
            const field = fieldOf(change.field);
            return (
              <div key={change.field} className="contents">
                <dt className="max-w-40 truncate text-fg-tertiary" title={field?.title ?? change.field}>
                  {field?.title ?? change.field}
                </dt>
                <dd className="line-clamp-2 min-w-0 text-fg tabular-nums [overflow-wrap:anywhere]">
                  {entry.op === 'create' ? formatValue(change.to, field) : `${formatValue(change.from, field)} → ${formatValue(change.to, field)}`}
                </dd>
              </div>
            );
          })}
        </dl>
      )}
    </li>
  );
}

/** The row a details panel shows, with its fields and history. */
function RecordDetails({ info, row, render, onClose }: { info: CollectionInfo; row: RecordRow; render: Record<string, (row: RecordRow) => ReactNode>; onClose: () => void }) {
  const name = info.key ? formatValue(row.fields[info.key] ?? row.id) : row.id;
  const panel = useRef<HTMLElement>(null);
  // Under a long page of rows the panel would open out of sight: bring it into view (no smooth scroll if motion is reduced).
  useEffect(() => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    panel.current?.scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
  }, []);
  return (
    <section ref={panel} aria-label={`${info.title}: ${name}`} className="appear mt-4 min-w-0 scroll-mt-16 rounded-md border border-border bg-bg p-4">
      <header className="flex min-w-0 items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-title-sm text-fg [overflow-wrap:anywhere]">{name}</h3>
          <p className="text-caption text-fg-tertiary">
            Added {formatAgo(row.createdAt)} · changed {formatAgo(row.updatedAt)}
          </p>
        </div>
        <Button variant="ghost" size="sm" aria-label="Close the details" onClick={onClose}>
          <XIcon aria-hidden />
        </Button>
      </header>
      <div className="mt-4 grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <dl className="grid min-w-0 grid-cols-[minmax(0,auto)_minmax(0,1fr)] content-start gap-x-4 gap-y-1.5 text-body">
          {info.fields.map((field) => (
            <div key={field.id} className="contents">
              <dt className="max-w-48 truncate text-fg-secondary" title={field.title}>
                {field.title}
              </dt>
              <dd className="min-w-0 text-fg tabular-nums whitespace-pre-wrap select-text [overflow-wrap:anywhere]">{render[field.id]?.(row) ?? formatValue(row.fields[field.id], field)}</dd>
            </div>
          ))}
        </dl>
        <div className="min-w-0">
          <h4 className="mb-2 text-label font-medium text-fg-secondary">History</h4>
          <RecordHistory collection={info.name} id={row.id} />
        </div>
      </div>
    </section>
  );
}

const PAGE = 25;

/**
 * A record collection as a table: a column per field (or the `fields` you name, in order), newest change first, in
 * pages. `render` replaces a field's cell; `rowActions` adds buttons at the end of each row, such as a
 * `WorkflowButton` on the row. Clicking a row opens its fields and history under the table. Live.
 */
export function RecordTable({
  collection,
  fields: only,
  render = {},
  rowActions,
  where,
  pageSize = PAGE,
  empty,
  caption,
}: {
  /** The collection's name in `pipeline.yaml`. */
  collection: string;
  /** Which fields to show, in order. Default: all of them. */
  fields?: string[];
  /** A cell of your own for a field, by field id. */
  render?: Record<string, (row: RecordRow) => ReactNode>;
  /** Buttons at the end of each row. */
  rowActions?: (row: RecordRow) => ReactNode;
  /** Only rows whose fields equal these values. */
  where?: RecordWhere;
  /** Rows per page, up to 1,000. Default 25. */
  pageSize?: number;
  /** What an empty collection says: what belongs here and how it fills. */
  empty?: ReactNode;
  caption?: string;
}) {
  const pipeline = usePipeline().data;
  const info = pipeline?.collections.find((item) => item.name === collection);
  // Pages are reached by cursor: each page's cursor is the last row id of the one before it.
  const [cursors, setCursors] = useState<Array<string | undefined>>([undefined]);
  const [selected, setSelected] = useState<RecordRow | null>(null);
  const filter = JSON.stringify(where ?? null);
  useEffect(() => {
    setCursors([undefined]);
    setSelected(null);
  }, [collection, filter, pageSize]);

  const pageIndex = cursors.length - 1;
  const page = useCollection(info ? collection : null, { ...(where ? { where } : {}), limit: pageSize, ...(cursors[pageIndex] ? { cursor: cursors[pageIndex] } : {}) });

  if (pipeline && !info) return <Notice tone="failed">This pipeline has no collection “{collection}”. Declare it under collections: in pipeline.yaml.</Notice>;
  if (page.error) return <Notice tone="failed">Couldn't read {info?.title ?? collection}: {page.error}</Notice>;

  // A selected row shows its latest fields while it's on this page.
  const current = selected ? (page.data?.find((row) => row.id === selected.id) ?? selected) : null;
  const fields = info ? (only ? only.flatMap((id) => info.fields.filter((field) => field.id === id)) : info.fields) : [];
  const columns: Column<RecordRow>[] = [
    ...fields.map(
      (field): Column<RecordRow> => ({
        key: field.id,
        title: field.title,
        numeric: field.type === 'number',
        sortable: false,
        render:
          render[field.id] ??
          ((row) =>
            row.fields[field.id] === undefined || row.fields[field.id] === null ? (
              <span className="text-fg-tertiary">–</span>
            ) : field.type === 'choice' || field.type === 'toggle' ? (
              // A one-word value never breaks mid-word in a squeezed column.
              <span className="whitespace-nowrap">{formatValue(row.fields[field.id], field)}</span>
            ) : (
              formatValue(row.fields[field.id], field)
            )),
      }),
    ),
    {
      key: '__updated',
      title: 'Changed',
      sortable: false,
      width: '112px',
      render: (row) => (
        <span className="whitespace-nowrap text-fg-secondary tabular-nums" title={new Date(row.updatedAt).toLocaleString()}>
          {formatAgo(row.updatedAt)}
        </span>
      ),
    },
    ...(rowActions
      ? [
          {
            key: '__actions',
            title: '',
            sortable: false,
            // Numeric cells sit right and don't clamp, which is what buttons need.
            numeric: true,
            render: (row: RecordRow) => (
              // A click or Enter on a button in the row is the button's, not the row's.
              // -my-1 keeps a row with a 28px button as tall as a row of text (36px).
              <div className="-my-1 flex items-center justify-end gap-2 text-left" onClick={stop} onKeyDown={stop}>
                {rowActions(row)}
              </div>
            ),
          } satisfies Column<RecordRow>,
        ]
      : []),
  ];

  const total = page.total ?? 0;
  const from = pageIndex * pageSize;
  const shownTo = from + (page.data?.length ?? 0);

  return (
    <div className="min-w-0">
      <Table<RecordRow>
        rows={page.data}
        loading={!info || page.loading}
        columns={columns}
        rowKey={(row) => row.id}
        caption={caption ?? info?.title}
        // Text columns keep about 140px each; a narrower frame scrolls the table sideways.
        minWidth={Math.max(560, columns.length * 140)}
        selectedKey={current?.id ?? null}
        onRowClick={(row) => setSelected(current?.id === row.id ? null : row)}
        empty={empty ?? (where ? 'No rows match.' : `No ${info?.title.toLowerCase() ?? 'rows'} yet. Steps, scripts and agents add them as they work.`)}
      />
      {total > pageSize && (
        <div className="mt-2 flex min-w-0 flex-wrap items-center justify-between gap-2">
          <p className="text-caption text-fg-tertiary tabular-nums" aria-live="polite">
            {(from + 1).toLocaleString()}–{shownTo.toLocaleString()} of {total.toLocaleString()}
          </p>
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="sm" disabled={pageIndex === 0} onClick={() => setCursors(cursors.slice(0, -1))}>
              <ChevronLeftIcon aria-hidden />
              Newer
            </Button>
            <Button variant="ghost" size="sm" disabled={!page.next} onClick={() => page.next && setCursors([...cursors, page.next])}>
              Older
              <ChevronRightIcon aria-hidden />
            </Button>
          </div>
        </div>
      )}
      {info && current && <RecordDetails key={current.id} info={info} row={current} render={render} onClose={() => setSelected(null)} />}
    </div>
  );
}
