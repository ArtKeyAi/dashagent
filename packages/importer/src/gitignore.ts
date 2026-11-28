import { existsSync } from 'node:fs';
import { lstat, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import ignore, { type Ignore } from 'ignore';
import { toPosix } from './files';

/**
 * `.gitignore` rules with git's semantics: each file's patterns are relative to its own folder, and the deepest file
 * that decides wins (a later `!pattern` re-includes). A folder that is ignored is never walked into, so negations
 * inside it can't bring anything back, as in git.
 */

export interface IgnoreRules {
  /** Adds the `.gitignore` text found in `dir` (relative to the rules' root, '' for the root). */
  add(dir: string, text: string): void;
  /** True when `path` (relative to the rules' root) is ignored. Folders are tested with `isDir`. */
  ignored(path: string, isDir: boolean): boolean;
}

export function newRules(): IgnoreRules {
  const sets: Array<{ dir: string; rules: Ignore }> = [];
  return {
    add(dir, text) {
      sets.push({ dir, rules: ignore().add(text) });
      // Deepest first, so the nearest .gitignore decides.
      sets.sort((a, b) => depth(b.dir) - depth(a.dir));
    },
    ignored(path, isDir) {
      for (const { dir, rules } of sets) {
        if (dir !== '' && !path.startsWith(`${dir}/`)) continue;
        const inner = dir === '' ? path : path.slice(dir.length + 1);
        if (!inner) continue;
        const result = rules.test(isDir ? `${inner}/` : inner);
        if (result.ignored) return true;
        if (result.unignored) return false;
      }
      return false;
    },
  };
}

function depth(dir: string): number {
  return dir === '' ? 0 : dir.split('/').length;
}

/** Reads `<dir>/.gitignore` when it's a regular file (never a link). */
export async function readGitignore(dir: string): Promise<string | null> {
  const file = join(dir, '.gitignore');
  if (!existsSync(file)) return null;
  const info = await lstat(file);
  return info.isFile() ? readFile(file, 'utf8') : null;
}

/**
 * The rules from `root` down to `folder` (both on disk; `folder` inside `root`), with the path of `folder` under
 * `root`. Files inside `folder` are tested as `<prefix>/<path>`. When the chain above ignores `folder` itself (the
 * user picked an ignored folder), only the folder's own rules apply: the choice to import it wins.
 */
export async function chainRules(root: string, folder: string): Promise<{ rules: IgnoreRules; prefix: string }> {
  const prefix = toPosix(relative(root, folder));
  const rules = newRules();
  if (prefix === '' || prefix === '.' || prefix.startsWith('..') || prefix.includes(':')) return { rules, prefix: '' };
  const parts = prefix.split('/');
  for (let index = 0; index < parts.length; index++) {
    const dir = parts.slice(0, index).join('/');
    const text = await readGitignore(join(root, ...parts.slice(0, index)));
    if (text !== null) rules.add(dir, text);
  }
  for (let index = 1; index <= parts.length; index++) {
    if (rules.ignored(parts.slice(0, index).join('/'), true)) return { rules: newRules(), prefix: '' };
  }
  return { rules, prefix };
}

/** True when a file or folder on disk under `root` is ignored by the `.gitignore` chain from `root` down to it. */
export async function ignoredOnDisk(root: string, abs: string, isDir: boolean, cache = new Map<string, string | null>()): Promise<boolean> {
  const path = toPosix(relative(root, abs));
  if (!path || path.startsWith('..') || path.includes(':')) return false;
  const parts = path.split('/');
  const rules = newRules();
  for (let index = 0; index < parts.length; index++) {
    const dir = parts.slice(0, index).join('/');
    if (!cache.has(dir)) cache.set(dir, await readGitignore(dir ? join(root, ...dir.split('/')) : root));
    const text = cache.get(dir);
    if (text) rules.add(dir, text);
  }
  for (let index = 1; index < parts.length; index++) {
    if (rules.ignored(parts.slice(0, index).join('/'), true)) return true;
  }
  return rules.ignored(path, isDir);
}
