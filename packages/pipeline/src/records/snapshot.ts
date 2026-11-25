import { RecordId, type RecordAuthor, type RecordFields, type RecordProblem } from '@dashagent/types';
import { checkFields, fieldValue, type CollectionSpec } from './fields';
import { logLine } from './log';

/**
 * Turns M5's `data/<name>.json` (a JSON array of objects, each with an `id` and maybe `updatedAt`) into upsert lines:
 * the collection's first snapshot. A keyed collection takes ids from the key field when it is set. Properties that
 * aren't declared fields, and values of the wrong type, are dropped and reported; items without an id are skipped.
 */
export function snapshotLines(
  spec: CollectionSpec,
  jsonText: string,
  by: RecordAuthor,
): { lines: string; problems: RecordProblem[] } {
  const file = `data/${spec.name}.json`;
  const problems: RecordProblem[] = [];
  const report = (message: string) => problems.push({ file, line: null, message });

  let items: unknown;
  try {
    items = JSON.parse(jsonText.replace(/^﻿/, ''));
  } catch {
    report('Not JSON.');
    return { lines: '', problems };
  }
  if (!Array.isArray(items)) {
    report('Expected a JSON array of rows.');
    return { lines: '', problems };
  }

  let lines = '';
  items.forEach((item: unknown, index) => {
    const name = `Item ${index + 1}`;
    if (!isObject(item)) {
      report(`${name} isn't an object, so it was skipped.`);
      return;
    }

    const fields: RecordFields = {};
    for (const [property, value] of Object.entries(item)) {
      if (!spec.fields.some((field) => field.id === property)) {
        if (property !== 'id' && property !== 'updatedAt') report(`${name}: "${property}" isn't a field, so it was dropped.`);
        continue;
      }
      const check = checkFields(spec, { [property]: value }, { creating: false });
      if (check.ok) Object.assign(fields, check.fields);
      else report(`${name}: ${check.problems.join(' ')} It was dropped.`);
    }

    const keyValue = spec.key === null ? null : fieldValue(fields, spec.key);
    const id = keyValue !== null ? String(keyValue) : typeof item.id === 'string' ? item.id : null;
    if (id === null || !RecordId.safeParse(id).success) {
      report(`${name} has no usable id, so it was skipped.`);
      return;
    }
    lines += logLine('upsert', id, fields, by, snapshotTime(item.updatedAt));
  });

  return { lines, problems };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `updatedAt` as milliseconds or an ISO date, else 0 so the snapshot folds before every later change. */
function snapshotTime(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const parsed = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : 0;
}
