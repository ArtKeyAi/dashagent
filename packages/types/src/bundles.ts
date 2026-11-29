import { z } from 'zod';
import { RecordRow } from './records';
import { SuiteId } from './suites';
import type { Contract } from './rpc';

/**
 * Files, documents and bundles (M6d layer 1, no LLM). Any document is read with its fields: YAML frontmatter split
 * from the body, with a sibling `meta.json` (or `<name>.meta.json`) merged over it. A bundle is a declared folder
 * pattern (`posts/{slug}`): one folder per item, with a primary document, a sidecar and optional parts.
 */

/** A file in the suite folder. M6d: `fields` when the caller asked for them (frontmatter, then `meta.json`). */
export const DashboardFile = z.object({
  path: z.string(),
  size: z.number().int().nonnegative(),
  modifiedAt: z.number(),
  fields: z.record(z.string(), z.unknown()).optional(),
});
export type DashboardFile = z.infer<typeof DashboardFile>;

export const DocumentInfo = z.object({
  /** Relative to the suite folder, with forward slashes. */
  path: z.string(),
  /** Frontmatter, with the sidecar `meta.json` merged over it. */
  fields: z.record(z.string(), z.unknown()),
  /** The text without its frontmatter. */
  body: z.string(),
  truncated: z.boolean(),
  modifiedAt: z.number(),
});
export type DocumentInfo = z.infer<typeof DocumentInfo>;

export const BundlePart = z.object({
  /** As declared; may hold `*` and `**`. */
  file: z.string(),
  title: z.string(),
  optional: z.boolean(),
  /** A glob part counts when anything matches. */
  present: z.boolean(),
  /** Matching paths, relative to the suite folder. */
  matches: z.array(z.string()),
});
export type BundlePart = z.infer<typeof BundlePart>;

export const BundleItem = z.object({
  bundle: z.string(),
  /** The `{key}` segment's value. */
  key: z.string(),
  /** The item folder, relative to the suite folder. */
  path: z.string(),
  title: z.string().nullable(),
  fields: z.record(z.string(), z.unknown()),
  parts: z.array(BundlePart),
  /** Required parts present, out of required parts. */
  done: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  /** The first missing required part: the resume hint. */
  next: BundlePart.nullable(),
  modifiedAt: z.number(),
  /** The record row with the same key, when the bundle names a collection. */
  row: RecordRow.nullable(),
});
export type BundleItem = z.infer<typeof BundleItem>;

export const BundleDetail = BundleItem.extend({
  primary: DocumentInfo.nullable(),
  files: z.array(DashboardFile),
});
export type BundleDetail = z.infer<typeof BundleDetail>;

const BundleName = z.string().min(1).max(40);

export const filesApi = {
  'documents.get': {
    params: z.object({ suiteId: SuiteId, path: z.string().min(1).max(500), maxBytes: z.number().int().min(1).optional() }),
    result: DocumentInfo,
  },
  'bundles.list': { params: z.object({ suiteId: SuiteId, name: BundleName }), result: z.array(BundleItem) },
  'bundles.get': { params: z.object({ suiteId: SuiteId, name: BundleName, key: z.string().min(1).max(200) }), result: BundleDetail },
} satisfies Contract;
export type FilesApi = typeof filesApi;

/** Files in a suite folder changed (a run, the dashboard, an edit): the hooks read them again. */
export const FilesChanged = z.object({ suiteId: SuiteId, paths: z.array(z.string()) });
export type FilesChanged = z.infer<typeof FilesChanged>;
