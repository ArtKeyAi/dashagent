import { lstatSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { BundleDetail, BundleItem, BundlePart, DashboardFile, DocumentInfo, RecordRow } from '@halfdesk/types';
import { pathInside, readDocument, readSidecar } from '../documents';
import type { BundleSpec, Suite } from '../load';
import { BUNDLE_KEY } from '../manifest';
import { globRegExp } from './glob';

/**
 * M6d layer 1: a declared bundle's items, worked out by code: which parts are present (a glob part counts when anything
 * matches), done out of total (required parts only), and the first missing required part (the resume hint). `rows`
 * are the linked collection's rows, matched by key (a keyed row's id is its key).
 */

/** Folders an item's file walk skips: big, generated or the app's own. */
const SKIPPED = new Set(['.git', 'node_modules', '.halfdesk', '.dashagent', '.venv', '__pycache__']);
/** The most files one item lists. */
const ITEM_FILES = 2000;
/** What a list reads of each primary document: enough for its frontmatter and first heading. */
const LIST_BYTES = 64_000;

/** The item folder for a key, relative to the suite folder: `posts/{slug}` and `best-shoes` give `posts/best-shoes`. */
export function itemPath(spec: BundleSpec, key: string): string {
  return spec.path
    .split('/')
    .map((part) => (BUNDLE_KEY.test(part) ? key : part))
    .join('/');
}

/** A key names one plain folder: no slashes, no `..`, nothing hidden, no drive or stream colon. */
function plainKey(key: string): boolean {
  return key.length > 0 && !/[/\\:\0]/.test(key) && !key.startsWith('.');
}

/** The keys of the items present: the folders that match the pattern, sorted. */
function bundleKeys(folder: string, spec: BundleSpec): string[] {
  const parts = spec.path.split('/');
  const at = parts.findIndex((part) => BUNDLE_KEY.test(part));
  const parent = parts.slice(0, at);
  const rest = parts.slice(at + 1);
  let full: string | null;
  try {
    full = parent.length > 0 ? pathInside(folder, parent.join('/')) : folder;
  } catch {
    return [];
  }
  if (!full) return [];
  let entries;
  try {
    entries = readdirSync(full, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((entry) => entry.isDirectory() && plainKey(entry.name))
    .filter((entry) => rest.length === 0 || lstatSync(join(full, entry.name, ...rest), { throwIfNoEntry: false })?.isDirectory())
    .map((entry) => entry.name)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** An item folder's files (relative to it), links not followed. */
function itemFiles(full: string): DashboardFile[] {
  const files: DashboardFile[] = [];
  const walk = (relative: string) => {
    let entries;
    try {
      entries = readdirSync(relative ? join(full, relative) : full, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (files.length >= ITEM_FILES) return;
      const path = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!SKIPPED.has(entry.name.toLowerCase())) walk(path);
      } else if (entry.isFile()) {
        const stats = statSync(join(full, path), { throwIfNoEntry: false });
        // Gone meanwhile: a run moved it.
        if (stats) files.push({ path, size: stats.size, modifiedAt: Math.round(stats.mtimeMs) });
      }
    }
  };
  walk('');
  return files;
}

/** Each declared part, present or not, with its matches relative to the suite folder. */
function partsOf(spec: BundleSpec, base: string, files: readonly DashboardFile[]): BundlePart[] {
  return spec.parts.map((part) => {
    const pattern = globRegExp(part.file);
    const matches = files.filter((file) => pattern.test(file.path)).map((file) => `${base}/${file.path}`);
    return { file: part.file, title: part.title, optional: part.optional, present: matches.length > 0, matches };
  });
}

/** Required parts present, out of required parts, and the first required part missing (where a resume starts). */
function completeness(parts: readonly BundlePart[]): { done: number; total: number; next: BundlePart | null } {
  const required = parts.filter((part) => !part.optional);
  return { done: required.filter((part) => part.present).length, total: required.length, next: required.find((part) => !part.present) ?? null };
}

const textOf = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : typeof value === 'number' && Number.isFinite(value) ? String(value) : null;

/** A Markdown body's first heading, at any level. */
function firstHeading(body: string): string | null {
  const match = /^ {0,3}#{1,6}[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/m.exec(body);
  return match ? match[1]!.trim() || null : null;
}

/** The title an item shows: its `title` field, then `meta_title`, then the primary's first heading, then its row's title. */
function itemTitle(fields: Record<string, unknown>, primary: DocumentInfo | null, row: RecordRow | null): string | null {
  return textOf(fields.title) ?? textOf(fields.meta_title) ?? (primary ? firstHeading(primary.body) : null) ?? textOf(row?.fields.title) ?? null;
}

async function readItem(folder: string, spec: BundleSpec, key: string, rows: readonly RecordRow[] | undefined, primaryBytes: number) {
  const base = itemPath(spec, key);
  const full = plainKey(key) ? pathInside(folder, base) : null;
  if (!full || !statSync(full, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`There is no "${key}" in ${spec.title}.`);
  const files = itemFiles(full);
  const parts = partsOf(spec, base, files);

  const has = (path: string) => files.some((file) => file.path.toLowerCase() === path.toLowerCase());
  // A primary that's half-written or unreadable shows no fields, not an error.
  const primary = spec.primary && has(spec.primary) ? await readDocument(folder, `${base}/${spec.primary}`, primaryBytes).catch(() => null) : null;
  const meta = await readSidecar(folder, `${base}/${spec.meta ?? 'meta.json'}`);
  const fields = { ...primary?.fields, ...meta?.fields };
  const row = rows?.find((candidate) => candidate.id === key) ?? null;
  const modifiedAt = files.reduce((latest, file) => Math.max(latest, file.modifiedAt), 0) || Math.round(statSync(full).mtimeMs);

  const item: BundleItem = {
    bundle: spec.name,
    key,
    path: base,
    title: itemTitle(fields, primary, row),
    fields,
    parts,
    ...completeness(parts),
    modifiedAt,
    row,
  };
  return { item, primary, files: files.map((file) => ({ ...file, path: `${base}/${file.path}` })) };
}

/** Every item present, most recently changed first. */
export async function listBundle(folder: string, spec: BundleSpec, rows?: RecordRow[]): Promise<BundleItem[]> {
  const items = await Promise.all(
    bundleKeys(folder, spec).map((key) =>
      readItem(folder, spec, key, rows, LIST_BYTES).then(
        (read) => read.item,
        // Removed between the listing and the read.
        () => null,
      ),
    ),
  );
  return items.filter((item) => item !== null).sort((a, b) => b.modifiedAt - a.modifiedAt || (a.key < b.key ? -1 : 1));
}

/** One bundle item with its primary document (in full) and its files, sorted by path. */
export async function bundleItem(folder: string, spec: BundleSpec, key: string, rows?: RecordRow[]): Promise<BundleDetail> {
  const { item, primary, files } = await readItem(folder, spec, key, rows, Number.POSITIVE_INFINITY);
  return { ...item, primary, files: files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)) };
}

/** The suite's data, as globs: collections (`data/**`), bundle folders and `outputs:`. Export's "Include my data". */
export function dataPaths(suite: Pick<Suite, 'bundles' | 'outputs' | 'collections'>): string[] {
  const globs = [
    ...(suite.collections.length > 0 ? ['data/**'] : []),
    ...suite.bundles.map((bundle) => `${itemPath(bundle, '*')}/**`),
    ...suite.outputs,
  ];
  return [...new Set(globs)];
}
