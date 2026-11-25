import { posix, win32 } from 'node:path';

/**
 * One path, in the agent's spellings: agy writes `C:\a\b` in tool calls, `C:/a/b` in permission
 * requests and `/C:/a/b` in finished tool calls, diffs and session lists. Relative paths resolve
 * against the session folder.
 */
export function normalizePath(path: string, cwd: string, platform: NodeJS.Platform = process.platform): string {
  const lib = platform === 'win32' ? win32 : posix;
  let value = path.replace(/^file:\/\//i, '');
  if (platform === 'win32') value = value.replace(/^\/([A-Za-z]:[\\/])/, '$1');
  return lib.resolve(cwd, value);
}

/** True when `path` is `folder` or inside it. Case-insensitive on Windows. */
export function isInside(path: string, folder: string, platform: NodeJS.Platform = process.platform): boolean {
  const lib = platform === 'win32' ? win32 : posix;
  const fold = (value: string) => (platform === 'win32' ? value.toLowerCase() : value);
  const relative = lib.relative(fold(lib.resolve(folder)), fold(lib.resolve(path)));
  return relative === '' || (!relative.startsWith('..') && !lib.isAbsolute(relative));
}

/** Rewrites `/C:/…` spellings inside free text (such as a tool title) to `C:\…`. */
export function normalizeText(text: string, platform: NodeJS.Platform = process.platform): string {
  if (platform !== 'win32') return text;
  return text.replace(/(^|[\s(])\/?([A-Za-z]:\/[^\s)]*)/g, (_, lead: string, path: string) => lead + path.replace(/\//g, '\\'));
}
