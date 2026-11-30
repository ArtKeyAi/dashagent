import type { GateKind, InputField, InputValue, InputValues, RecordFields, RecordHistoryEntry } from '@dashagent/types';

/** Pure helpers for record collections in dashboards (M5b): charts from a collection's history, inputs from a row. */

/** The gate kinds that always ask (money, publish, send, delete). A dashboard decides them only on the user's click. */
export const ALWAYS_ASK_KINDS: readonly GateKind[] = ['money', 'publish', 'send', 'delete'];

export const isAlwaysAskKind = (kind: GateKind) => ALWAYS_ASK_KINDS.includes(kind);

/** One point of a row's history: the row's fields as they were after one change, plus when, which row and `value`. */
export type HistoryPoint = Record<string, InputValue | null> & {
  /** The row's id. */
  id: string;
  /** When the change happened (epoch ms). */
  at: number;
  /** The charted field's value after the change, when it's a number. */
  value: number | null;
};

/**
 * A line chart's data from a collection's history: one point per change of each row, carrying the row's fields as
 * they stood after it, so a field that didn't change still has its value. Pass the whole history (not narrowed by
 * `field`), oldest first, as `useRecordHistory` gives it; deletes end a row's line. Plot it with
 * `<LineChart data={points.filter((p) => p.id === row)} x="at" y="value" />`, or `x` on another field such as `day`.
 */
export function seriesFromHistory(history: readonly RecordHistoryEntry[], field: string): HistoryPoint[] {
  const rows = new Map<string, Record<string, InputValue | null>>();
  const points: HistoryPoint[] = [];
  for (const entry of history) {
    if (entry.op === 'delete') {
      rows.delete(entry.id);
      continue;
    }
    const fields = { ...(rows.get(entry.id) ?? {}) };
    for (const change of entry.changes) fields[change.field] = change.to;
    rows.set(entry.id, fields);
    const value = fields[field];
    points.push({ ...fields, id: entry.id, at: entry.at, value: typeof value === 'number' ? value : null });
  }
  return points;
}

/**
 * The inputs a data row gives a workflow: each input whose id matches one of the row's fields and whose value fits
 * the input's type. Numbers become text for a text input; anything that doesn't fit is left out.
 */
export function inputsFromRecord(inputs: readonly InputField[], fields: RecordFields): InputValues {
  const values: InputValues = {};
  for (const input of inputs) {
    if (!Object.hasOwn(fields, input.id)) continue;
    const value = fields[input.id];
    if (value === null || value === undefined) continue;
    switch (input.type) {
      case 'text':
      case 'longText':
        if (typeof value !== 'boolean') values[input.id] = String(value);
        break;
      case 'number':
        if (typeof value === 'number') values[input.id] = value;
        else if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) values[input.id] = Number(value);
        break;
      case 'toggle':
        if (typeof value === 'boolean') values[input.id] = value;
        break;
      case 'choice':
        if (typeof value === 'string' && input.options.includes(value)) values[input.id] = value;
        break;
    }
  }
  return values;
}
