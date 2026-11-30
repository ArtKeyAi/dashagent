import { homedir } from 'node:os';
import { resolve, sep } from 'node:path';

const samePrefix = (path: string, root: string) =>
  process.platform === 'win32' ? path.toLowerCase().startsWith(root.toLowerCase()) : path.startsWith(root);

/** True when `path` (real) is `folder` (real) or inside it. */
export function isInside(folder: string, path: string): boolean {
  const root = folder.endsWith(sep) ? folder : `${folder}${sep}`;
  return samePrefix(`${path}${sep}`, root);
}

const TILDE = process.platform === 'win32' ? /^~(?=$|[\\/])/ : /^~(?=$|\/)/;

/**
 * A path the user typed or pasted, as an absolute path: `~` is their home folder, and a relative path starts there
 * too, never in whatever folder the app was started from.
 */
export function typedPath(input: string, home: string = homedir()): string {
  return resolve(home, input.trim().replace(TILDE, () => home));
}
