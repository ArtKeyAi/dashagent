import { sep } from 'node:path';

const samePrefix = (path: string, root: string) =>
  process.platform === 'win32' ? path.toLowerCase().startsWith(root.toLowerCase()) : path.startsWith(root);

/** True when `path` (real) is `folder` (real) or inside it. */
export function isInside(folder: string, path: string): boolean {
  const root = folder.endsWith(sep) ? folder : `${folder}${sep}`;
  return samePrefix(`${path}${sep}`, root);
}
