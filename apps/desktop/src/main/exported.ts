import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * The files each suite's exports wrote, this session (2026-12-03). A dashboard may open or reveal only these: a path
 * it made up, or one another suite exported, is refused. Windows and macOS compare paths without case.
 */
export function createExported(platform: string = process.platform) {
  const written = new Map<string, Set<string>>();
  const key = (path: string) => (platform === 'win32' || platform === 'darwin' ? resolve(path).toLowerCase() : resolve(path));

  return {
    /** An export of this suite wrote `path`. */
    remember(suiteId: string, path: string): void {
      const paths = written.get(suiteId) ?? new Set<string>();
      paths.add(key(path));
      written.set(suiteId, paths);
    },
    /** The full path, when this suite's export wrote it and it's still there; otherwise throws why not. */
    check(suiteId: string, path: string): string {
      const full = resolve(path);
      if (!written.get(suiteId)?.has(key(full))) throw new Error('Only a file this dashboard exported can be opened or shown.');
      if (!existsSync(full)) throw new Error('That file is no longer where it was saved.');
      return full;
    },
  };
}

export type Exported = ReturnType<typeof createExported>;
