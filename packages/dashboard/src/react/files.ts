import type { BundleDetail, BundleItem, DashboardFile, DocumentInfo } from '@dashagent/types';
import { useDashboard, useResource, type Resource } from './hooks';

/**
 * M6d layer 1: files, documents and bundles, kept current as the folder changes (the `files` topic). Task 1 fills the
 * orchestrator side and refines these hooks.
 */

export interface FilesOptions {
  /** Each document's fields too: frontmatter, then `meta.json`. */
  fields?: boolean;
}

/** Files the dashboard may read, optionally narrowed by a glob. */
export function useFiles(glob?: string, options: FilesOptions = {}): Resource<DashboardFile[]> {
  const { call } = useDashboard();
  const fields = options.fields === true;
  return useResource(`files:${glob ?? ''}:${fields}`, () => call('files.list', { ...(glob ? { glob } : {}), ...(fields ? { fields } : {}) }), ['files']);
}

/** A document with its fields and body. Null reads nothing. */
export function useDocument(path: string | null): Resource<DocumentInfo> {
  const { call } = useDashboard();
  return useResource(path ? `document:${path}` : null, () => call('documents.get', { path: path! }), ['files']);
}

/** A declared bundle's items: parts present, done out of total, and the first missing part. */
export function useBundles(name: string): Resource<BundleItem[]> {
  const { call } = useDashboard();
  return useResource(`bundles:${name}`, () => call('bundles.list', { name }), ['files']);
}

/** One bundle item with its primary document and files. Null reads nothing. */
export function useBundle(name: string, key: string | null): Resource<BundleDetail> {
  const { call } = useDashboard();
  return useResource(key ? `bundle:${name}:${key}` : null, () => call('bundles.get', { name, key: key! }), ['files']);
}
