import { statSync, watch, type FSWatcher } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import type { SuiteSummary } from '@halfdesk/types';
import type { ServiceContext } from '../context';

/**
 * M6d: each suite's folder, watched (recursive, debounced), so documents, bundles and file lists refresh while a run
 * writes: `files.changed { suiteId, paths }`, which the dashboard frames get as their `files` topic. The watchers
 * follow the suites list (`suites.changed`): a new suite is watched, a removed one isn't.
 */

export const DEBOUNCE_MS = 300;
/** Folders whose changes nobody reads: big, generated or the app's own. */
// `.dashagent` and `.dashagent-dev`: the same folders from before the rename to Halfdesk.
const IGNORED = new Set(['.git', 'node_modules', '.halfdesk', '.halfdesk-dev', '.dashagent', '.dashagent-dev']);
/** The most paths one event names; the hooks read everything again anyway. */
const MAX_PATHS = 200;

/**
 * What a watcher's filename means: a changed path (relative, forward slashes), null to ignore it, or `gone` when the
 * watched folder itself was moved or deleted. On Windows, Node then reports the folder's absolute path over and over,
 * with no error event, so the watcher has to stop itself.
 */
export function changedPath(filename: string | null): string | null | 'gone' {
  if (!filename) return null;
  if (isAbsolute(filename) || filename.startsWith('\\\\?\\')) return 'gone';
  const path = filename.replaceAll('\\', '/');
  const first = path.split('/')[0]!.toLowerCase();
  return IGNORED.has(first) ? null : path;
}

/** Collects paths and hands them over once nothing changed for `ms`. */
export function createBatcher(flush: (paths: string[]) => void, ms = DEBOUNCE_MS) {
  const paths = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  return {
    add(path: string) {
      if (paths.size < MAX_PATHS) paths.add(path);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        const batch = [...paths];
        paths.clear();
        flush(batch);
      }, ms);
      timer.unref?.();
    },
    close() {
      if (timer) clearTimeout(timer);
      timer = null;
      paths.clear();
    },
  };
}

export interface Watched {
  folder: string;
  close(): void;
}

/**
 * A folder's own `change` says only that its metadata changed. On Windows, reading a folder can change its access
 * time, so counting it would make every refetch that lists a folder report a change, and the dashboards refetch again.
 * What changed inside a folder is reported on its files.
 */
const isFolder = (path: string) => statSync(path, { throwIfNoEntry: false })?.isDirectory() === true;

/** One folder's watcher, or null when it can't be watched (it's gone, say). `gone` runs once if it disappears. */
export function watchFolder(folder: string, changed: (paths: string[]) => void, gone: () => void): Watched | null {
  const batch = createBatcher(changed);
  let watcher: FSWatcher;
  const close = () => {
    batch.close();
    watcher.close();
  };
  try {
    watcher = watch(folder, { recursive: true }, (event, filename) => {
      const path = changedPath(filename);
      if (path === 'gone') {
        close();
        gone();
      } else if (path && !(event === 'change' && isFolder(join(folder, path)))) {
        batch.add(path);
      }
    });
  } catch {
    return null;
  }
  watcher.on('error', () => {
    close();
    gone();
  });
  watcher.unref();
  return { folder, close };
}

/** Watches every suite's folder until `close`. Call once the handlers exist: it lists the suites. */
export function watchSuiteFolders(context: ServiceContext): { close(): void } {
  const watched = new Map<string, Watched>();
  let closed = false;

  const sync = (suites: Pick<SuiteSummary, 'id' | 'folder'>[]) => {
    if (closed) return;
    const folders = new Map(suites.map((suite) => [suite.id, suite.folder]));
    for (const [id, entry] of watched) {
      if (folders.get(id) === entry.folder) continue;
      entry.close();
      watched.delete(id);
    }
    for (const [suiteId, folder] of folders) {
      if (watched.has(suiteId)) continue;
      const entry = watchFolder(
        folder,
        (paths) => context.emit({ name: 'files.changed', payload: { suiteId, paths } }),
        () => {
          if (watched.get(suiteId) === entry) watched.delete(suiteId);
        },
      );
      if (entry) watched.set(suiteId, entry);
    }
  };

  const stop = context.on((event) => {
    if (event.name === 'suites.changed') sync(event.payload);
  });
  context
    .call('suites.list', {})
    .then(sync)
    .catch((error: unknown) => console.error(`[orchestrator] Couldn't watch the suite folders: ${(error as Error).message}`));

  return {
    close() {
      closed = true;
      stop();
      for (const entry of watched.values()) entry.close();
      watched.clear();
    },
  };
}
