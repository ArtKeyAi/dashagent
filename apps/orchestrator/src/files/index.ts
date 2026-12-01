import { bundleItem, listBundle, loadSuite, readDocument, type BundleSpec } from '@dashagent/suite';
import type { RecordRow } from '@dashagent/types';
import type { ServiceContext } from '../context';
import type { HandlerGroup } from '../handlers';

export { watchSuiteFolders } from './watch';

/**
 * M6d layer 1 in the orchestrator: documents and bundles (`readDocument`, `listBundle`, `bundleItem`), one call per
 * bundle. The folder watcher and its `files.changed` events are in `watch.ts`.
 */

/** A declared bundle of the suite, or why there's none. */
async function bundleOf(folder: string, name: string): Promise<BundleSpec> {
  const loaded = await loadSuite(folder);
  if (!loaded.ok) throw new Error(`The suite doesn't load, so its bundles can't be read: ${loaded.problems[0]?.message ?? 'it has problems'}`);
  const spec = loaded.suite.bundles.find((bundle) => bundle.name === name);
  if (!spec) throw new Error(`There is no bundle "${name}" in suite.yaml.`);
  return spec;
}

/** Every row of the bundle's collection, or none when it names no collection. */
async function rowsOf(context: ServiceContext, suiteId: string, spec: BundleSpec): Promise<RecordRow[] | undefined> {
  if (!spec.collection) return undefined;
  const rows: RecordRow[] = [];
  let cursor: string | undefined;
  do {
    const page = await context.call('records.list', { suiteId, collection: spec.collection, limit: 1000, ...(cursor ? { cursor } : {}) });
    rows.push(...page.rows);
    cursor = page.next ?? undefined;
  } while (cursor);
  return rows;
}

export function createFileHandlers(context: ServiceContext): HandlerGroup<'documents.get' | 'bundles.list' | 'bundles.get'> {
  const folderOf = async (suiteId: string) => (await context.call('suites.get', { suiteId })).folder;
  return {
    async 'documents.get'({ suiteId, path, maxBytes }) {
      return readDocument(await folderOf(suiteId), path, maxBytes);
    },
    async 'bundles.list'({ suiteId, name }) {
      const folder = await folderOf(suiteId);
      const spec = await bundleOf(folder, name);
      return listBundle(folder, spec, await rowsOf(context, suiteId, spec));
    },
    async 'bundles.get'({ suiteId, name, key }) {
      const folder = await folderOf(suiteId);
      const spec = await bundleOf(folder, name);
      return bundleItem(folder, spec, key, await rowsOf(context, suiteId, spec));
    },
  };
}
