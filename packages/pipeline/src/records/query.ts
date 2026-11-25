import type { RecordId, RecordRow, RecordWhere } from '@dashagent/types';
import { fieldValue } from './fields';

export interface RowQuery {
  /** Every listed field equals its value. An absent field counts as null. */
  where?: RecordWhere;
  /** Rows per page; all of them when left out. */
  limit?: number;
  /** The last row's id of the previous page. A cursor that's no longer in the rows gives an empty page. */
  cursor?: RecordId;
}

/** One page of rows, kept in the order given. `total` counts every row that matches. */
export function queryRows(rows: RecordRow[], query: RowQuery = {}): { rows: RecordRow[]; next: RecordId | null; total: number } {
  const where = Object.entries(query.where ?? {});
  const matching = rows.filter((row) => where.every(([field, value]) => fieldValue(row.fields, field) === value));

  const start = query.cursor === undefined ? 0 : matching.findIndex((row) => row.id === query.cursor) + 1;
  if (start === 0 && query.cursor !== undefined) return { rows: [], next: null, total: matching.length };

  const page = matching.slice(start, query.limit === undefined ? undefined : start + query.limit);
  const last = page.at(-1);
  const next = last !== undefined && start + page.length < matching.length ? last.id : null;
  return { rows: page, next, total: matching.length };
}
