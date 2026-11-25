import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { join, posix } from 'node:path';

/** Small file helpers shared by the importer's modules. Paths inside a source or a stage use forward slashes. */

/** File names Windows reserves, with or without an extension. */
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(\..*)?$/i;

/** Why a relative path can't be written on every platform, or null when it can. */
export function unsafePath(path: string): string | null {
  if (path.length === 0) return 'empty path';
  if (/^[A-Za-z]:/.test(path) || path.startsWith('/') || path.startsWith('\\')) return 'absolute path';
  const parts = path.split(/[\\/]/);
  for (const part of parts) {
    if (part === '..') return 'escapes the folder';
    if (part === '' || part === '.') continue;
    if (part.includes(':')) return 'name with ":" (alternate data stream or drive)';
    if (WINDOWS_RESERVED.test(part)) return 'name Windows reserves';
    if (/[. ]$/.test(part)) return 'name ending in a dot or space';
    // eslint-disable-next-line no-control-regex
    if (/[<>"|?*\u0000-\u001f]/.test(part)) return 'character Windows doesn\'t allow';
  }
  if (path.length > 180) return 'path too long for Windows';
  return null;
}

/** `a\b/./c` → `a/b/c`. */
export function toPosix(path: string): string {
  return posix.normalize(path.replaceAll('\\', '/')).replace(/^\.\//, '').replace(/\/$/, '');
}

/** True when a relative path stays inside its root. */
export function staysInside(path: string): boolean {
  const normal = toPosix(path);
  return normal !== '..' && !normal.startsWith('../') && !normal.startsWith('/') && !/^[A-Za-z]:/.test(normal);
}

/** Every regular file under `dir`, relative and sorted. Symlinks and junctions are never followed. */
export async function listFiles(dir: string): Promise<string[]> {
  const files: string[] = [];
  async function walk(relative: string): Promise<void> {
    const entries = await readdir(join(dir, relative), { withFileTypes: true });
    for (const entry of entries) {
      const path = relative ? `${relative}/${entry.name}` : entry.name;
      const info = await lstat(join(dir, path));
      if (info.isSymbolicLink()) continue;
      if (info.isDirectory()) await walk(path);
      else if (info.isFile()) files.push(path);
    }
  }
  if (existsSync(dir)) await walk('');
  return files.sort();
}

export function sha256(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

/** Path → content hash for every file under `dir`. The base of "unchanged source" checks and merge plans. */
export async function fileHashes(dir: string): Promise<Record<string, string>> {
  const hashes: Record<string, string> = {};
  for (const path of await listFiles(dir)) hashes[path] = sha256(await readFile(join(dir, path)));
  return hashes;
}

/** One hash for a whole tree: unchanged files and names give the same hash. */
export function treeHash(hashes: Record<string, string>): string {
  return sha256(
    Object.keys(hashes)
      .sort()
      .map((path) => `${path}\0${hashes[path]}`)
      .join('\n'),
  );
}

/** Reads a text file under `root`, or null when it isn't there. */
export async function readText(root: string, path: string): Promise<string | null> {
  const full = join(root, path);
  if (!existsSync(full)) return null;
  const info = await lstat(full);
  if (!info.isFile()) return null;
  return (await readFile(full, 'utf8')).replace(/^\ufeff/, '');
}

/** Parses JSON, or JSONC with comments and trailing commas. Null when it isn't valid. */
export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    try {
      return JSON.parse(stripJsonComments(text));
    } catch {
      return null;
    }
  }
}

function stripJsonComments(text: string): string {
  let out = '';
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (inString) {
      out += char;
      if (char === '\\') out += text[++i] ?? '';
      else if (char === '"') inString = false;
    } else if (char === '"') {
      inString = true;
      out += char;
    } else if (char === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else if (char === '/' && text[i + 1] === '*') {
      i = text.indexOf('*/', i + 2);
      if (i < 0) break;
      i++;
    } else out += char;
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

export function asStrings(value: unknown): string[] {
  if (typeof value === 'string') return value.split(/[,\s]+/).filter(Boolean);
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

/** True when the bytes look like text: no NUL byte in the first 8 KB. */
export function looksLikeText(data: Uint8Array): boolean {
  const end = Math.min(data.length, 8192);
  for (let i = 0; i < end; i++) if (data[i] === 0) return false;
  return true;
}
