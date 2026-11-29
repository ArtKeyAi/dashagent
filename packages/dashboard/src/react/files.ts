import type { BundleDetail, BundleItem, DashboardFile, DocumentInfo } from '@dashagent/types';
import type { Dashboard } from './dashboard';
import { useDashboard, useResource, type Resource } from './hooks';
import type { Topic } from './store';

/**
 * M6d layer 1: files, documents and bundles, kept current as the folder changes. The orchestrator watches the suite's
 * folder and sends the `files` topic, so these refetch while a run writes, not only after the dashboard's own writes.
 */

export interface FilesOptions {
  /** Each document's fields too: frontmatter, then `meta.json`. */
  fields?: boolean;
}

/** What a hook caches: its key (null reads nothing), how it fetches, and the topic that refetches it. */
interface Spec<T> {
  key: string | null;
  fetch: () => Promise<T>;
  topics: readonly Topic[];
}

const FILES: readonly Topic[] = ['files'];

/** The hooks' resources, as plain data, so a test can drive them through a real store. */
export const fileResources = {
  files: (call: Dashboard['call'], glob?: string, options: FilesOptions = {}): Spec<DashboardFile[]> => {
    const fields = options.fields === true;
    return {
      key: `files:${glob ?? ''}:${fields}`,
      fetch: () => call('files.list', { ...(glob ? { glob } : {}), ...(fields ? { fields } : {}) }),
      topics: FILES,
    };
  },
  document: (call: Dashboard['call'], path: string | null): Spec<DocumentInfo> => ({
    key: path ? `document:${path}` : null,
    fetch: () => call('documents.get', { path: path! }),
    topics: FILES,
  }),
  bundles: (call: Dashboard['call'], name: string): Spec<BundleItem[]> => ({
    key: `bundles:${name}`,
    fetch: () => call('bundles.list', { name }),
    topics: FILES,
  }),
  bundle: (call: Dashboard['call'], name: string, key: string | null): Spec<BundleDetail> => ({
    key: key ? `bundle:${name}:${key}` : null,
    fetch: () => call('bundles.get', { name, key: key! }),
    topics: FILES,
  }),
};

function useSpec<T>(spec: Spec<T>): Resource<T> {
  return useResource(spec.key, spec.fetch, spec.topics);
}

/** Files the dashboard may read, optionally narrowed by a glob. With `{ fields: true }`, each document's fields too. */
export function useFiles(glob?: string, options: FilesOptions = {}): Resource<DashboardFile[]> {
  return useSpec(fileResources.files(useDashboard().call, glob, options));
}

/** A document with its fields (frontmatter, then `meta.json`) and its body. Null reads nothing. */
export function useDocument(path: string | null): Resource<DocumentInfo> {
  return useSpec(fileResources.document(useDashboard().call, path));
}

/** A declared bundle's items: parts present, done out of total, and the first missing part. */
export function useBundles(name: string): Resource<BundleItem[]> {
  return useSpec(fileResources.bundles(useDashboard().call, name));
}

/** One bundle item with its primary document and files. Null reads nothing. */
export function useBundle(name: string, key: string | null): Resource<BundleDetail> {
  return useSpec(fileResources.bundle(useDashboard().call, name, key));
}
