import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { BundleItem, InputValues, RecordFields } from '@dashagent/types';
import { bundleItem, itemPath } from '../bundles';
import type { Suite } from '../load';

/** Free text as a folder key: lowercase, spaces to hyphens, only `a-z 0-9 -`. */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

/** One path segment, never `..` or a separator. */
const SAFE_KEY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
const keyOf = (value: unknown) => (typeof value === 'string' && SAFE_KEY.test(value) ? value : null);

/**
 * The bundle item a run is about (M6d resume), for its prompt's progress line. The key is the data row's when the row
 * is in the bundle's collection, else an input named like the bundle's `{key}`, else a text input slugified, trusted only
 * when that folder exists (a suite's own slug rule may differ). Null when nothing fits or the bundle can't be read.
 */
export async function runItem(
  suite: Pick<Suite, 'folder' | 'bundles'>,
  run: { inputs: InputValues; row?: { collection: string; id: string; fields: RecordFields | null } | null },
): Promise<BundleItem | null> {
  const { inputs, row } = run;
  for (const spec of suite.bundles) {
    const fromRow = row && row.collection === spec.collection ? (keyOf(row.fields?.[spec.key]) ?? keyOf(row.id)) : null;
    const guessed = () =>
      Object.values(inputs)
        .flatMap((value) => (typeof value === 'string' ? [keyOf(slugify(value))] : []))
        .find((key): key is string => key !== null && existsSync(join(suite.folder, itemPath(spec, key))));
    const key = fromRow ?? keyOf(inputs[spec.key]) ?? guessed();
    if (!key) continue;
    try {
      return await bundleItem(suite.folder, spec, key);
    } catch {
      // Not readable (or not built yet): the prompt just has no progress line.
      return null;
    }
  }
  return null;
}
