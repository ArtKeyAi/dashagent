import { RpcError, type DashboardFile } from '@dashagent/types';
import type { ServiceContext } from '../context';
import type { HandlerGroup } from '../handlers';

/**
 * M6d layer 1 in the orchestrator: documents and bundles (`readDocument`, `listBundle`, `bundleItem`), the folder
 * watcher and its `files.changed` events. Filled by task 1.
 */
export function createFileHandlers(context: ServiceContext): HandlerGroup<'documents.get' | 'bundles.list' | 'bundles.get'> {
  void context;
  return {
    'documents.get': () => {
      throw new RpcError('not_implemented', 'documents.get: not implemented (M6d task 1)');
    },
    'bundles.list': () => {
      throw new RpcError('not_implemented', 'bundles.list: not implemented (M6d task 1)');
    },
    'bundles.get': () => {
      throw new RpcError('not_implemented', 'bundles.get: not implemented (M6d task 1)');
    },
  };
}

/** A dashboard's `files.list` with `fields: true`: each document's fields added (frontmatter, then `meta.json`). */
export async function withFields(folder: string, files: DashboardFile[]): Promise<DashboardFile[]> {
  void folder;
  void files;
  throw new RpcError('not_implemented', 'files.list with fields: not implemented (M6d task 1)');
}
