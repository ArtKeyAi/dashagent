import { chmodSync, existsSync, lstatSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Deletes a folder and everything in it. Git writes its pack files read-only, and on Windows Node's `rmSync` can't
 * delete a read-only file (EPERM), so files are made writable first. Links are removed, never followed.
 */
export function removeTree(path: string): void {
  if (!existsSync(path)) return;
  if (process.platform === 'win32') makeWritable(path);
  rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

function makeWritable(path: string): void {
  let stat;
  try {
    stat = lstatSync(path);
  } catch {
    return;
  }
  if (stat.isSymbolicLink()) return;
  if (stat.isDirectory()) {
    for (const name of readdirSync(path)) makeWritable(join(path, name));
  } else if ((stat.mode & 0o200) === 0) {
    try {
      chmodSync(path, 0o666);
    } catch {
      // rmSync reports it.
    }
  }
}
