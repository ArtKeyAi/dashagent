import type { BundleDetail, BundleItem, RecordRow } from '@dashagent/types';
import type { BundleSpec, Suite } from '../load';

/**
 * M6d layer 1: a declared bundle's items, worked out by code: which parts are present (a glob part counts when anything
 * matches), done out of total (required parts only), and the first missing required part (the resume hint). `rows`
 * are the linked collection's rows, matched by key. Filled by task 1.
 */
export async function listBundle(folder: string, spec: BundleSpec, rows?: RecordRow[]): Promise<BundleItem[]> {
  void folder;
  void spec;
  void rows;
  throw new Error('not implemented (M6d task 1)');
}

/** One bundle item with its primary document and files. Filled by task 1. */
export async function bundleItem(folder: string, spec: BundleSpec, key: string, rows?: RecordRow[]): Promise<BundleDetail> {
  void folder;
  void spec;
  void key;
  void rows;
  throw new Error('not implemented (M6d task 1)');
}

/** The suite's data, as globs: collections (`data/**`), bundle folders and `outputs:`. Export's "Include my data". Filled by task 1. */
export function dataPaths(suite: Pick<Suite, 'bundles' | 'outputs' | 'collections'>): string[] {
  void suite;
  throw new Error('not implemented (M6d task 1)');
}
