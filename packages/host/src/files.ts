import { randomBytes } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { basename, dirname, join, sep } from 'node:path';
import { globRegExp, pathProblem, type PathUse } from '@halfdesk/dashboard/check';
import { isDocument, readDocument } from '@halfdesk/suite';
import { DASHBOARD_FILE_LIMIT, type DashboardFile } from '@halfdesk/types';

/**
 * A dashboard's files (M5 `files.*`): anything inside its suite folder, nothing outside. Each path passes the
 * lexical check (`pathProblem`), then resolves with `realpath`, so a junction or a link can't lead out.
 */

/** Folders `files.list` doesn't walk: big, generated or the app's own. */
const SKIPPED = new Set(['.git', 'node_modules', '.venv', '__pycache__']);
/** The most files one `files.list` returns. */
export const FILE_LIST_LIMIT = 5000;
/** What `files.list` with `fields` reads of each document: enough for its frontmatter. */
const FIELDS_BYTES = 16_000;
/** Documents read at once, so a big folder doesn't open thousands of files together. */
const PARALLEL = 16;

const samePrefix = (path: string, root: string) =>
  process.platform === 'win32' ? path.toLowerCase().startsWith(root.toLowerCase()) : path.startsWith(root);

/** True when `path` (real) is `folder` (real) or inside it. */
export function isInside(folder: string, path: string): boolean {
  const root = folder.endsWith(sep) ? folder : `${folder}${sep}`;
  return samePrefix(`${path}${sep}`, root);
}

/**
 * The absolute path a dashboard path names, after every check. For a path that doesn't exist yet (a write), its
 * deepest existing part must resolve inside the folder. Throws with the reason when the path is refused.
 */
export function resolvePath(folder: string, path: string, use: PathUse): string {
  const problem = pathProblem(path, use);
  if (problem) throw new Error(problem);
  const root = realpathSync.native(folder);
  let existing = join(root, ...path.split('/'));
  const rest: string[] = [];
  // lstat, not exists: a dangling link is a part that exists, and realpath refuses it below.
  while (!lstatSync(existing, { throwIfNoEntry: false })) {
    rest.unshift(basename(existing));
    existing = dirname(existing);
  }
  let real: string;
  try {
    real = realpathSync.native(existing);
  } catch {
    throw new Error(`"${path}" goes through a link that leads nowhere.`);
  }
  if (!isInside(root, real)) throw new Error(`"${path}" leads outside the suite folder.`);
  return join(real, ...rest);
}

/** An existing file or folder, for reading, previews and opening. */
export function existingPath(folder: string, path: string): string {
  const full = resolvePath(folder, path, 'read');
  if (!lstatSync(full, { throwIfNoEntry: false })) throw new Error(`There is no "${path}" in the suite folder.`);
  return full;
}

/**
 * Runs a file operation for a dashboard. A system error (EPERM, EBUSY…) carries the absolute path in its message, so
 * the dashboard gets its code and the relative path instead.
 */
export async function forDashboard<T>(path: string, operation: () => T | Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (!code) throw error;
    throw new Error(`Couldn't use "${path}" (${code}).`);
  }
}

/** The folder's files, newest first, optionally narrowed by a glob. Links aren't followed. */
export function listFiles(folder: string, glob?: string): DashboardFile[] {
  const root = realpathSync.native(folder);
  const match = glob ? globRegExp(glob) : null;
  const files: DashboardFile[] = [];
  const walk = (relative: string) => {
    for (const entry of readdirSync(join(root, relative), { withFileTypes: true })) {
      if (files.length >= FILE_LIST_LIMIT) return;
      const path = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!SKIPPED.has(entry.name.toLowerCase())) walk(path);
      } else if (entry.isFile() && (!match || match.test(path))) {
        try {
          const stats = statSync(join(root, path));
          files.push({ path, size: stats.size, modifiedAt: Math.round(stats.mtimeMs) });
        } catch {
          // Gone meanwhile.
        }
      }
    }
  };
  walk('');
  return files.sort((a, b) => b.modifiedAt - a.modifiedAt || (a.path < b.path ? -1 : 1));
}

/** A text file as UTF-8, cut at `maxBytes` (a preview), and never past `DASHBOARD_FILE_LIMIT` bytes. */
export async function readText(
  folder: string,
  path: string,
  maxBytes: number = DASHBOARD_FILE_LIMIT,
): Promise<{ path: string; text: string; truncated: boolean; size: number }> {
  const { data, truncated, size } = await readHead(folder, path, maxBytes);
  return { path, text: data.toString('utf8').replace(/^﻿/, ''), truncated, size };
}

/** A file's bytes as base64 (`files.read` with `as: 'bytes'`), with the same limits as `readText`; `text` is empty. */
export async function readBytes(
  folder: string,
  path: string,
  maxBytes: number = DASHBOARD_FILE_LIMIT,
): Promise<{ path: string; text: string; base64: string; truncated: boolean; size: number }> {
  const { data, truncated, size } = await readHead(folder, path, maxBytes);
  return { path, text: '', base64: data.toString('base64'), truncated, size };
}

async function readHead(folder: string, path: string, maxBytes: number): Promise<{ data: Buffer; truncated: boolean; size: number }> {
  const full = existingPath(folder, path);
  const stats = statSync(full);
  if (!stats.isFile()) throw new Error(`"${path}" isn't a file.`);
  const handle = await open(full, 'r');
  try {
    const length = Math.min(stats.size, maxBytes, DASHBOARD_FILE_LIMIT);
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, 0);
    return { data: buffer.subarray(0, bytesRead), truncated: stats.size > length, size: stats.size };
  } finally {
    await handle.close();
  }
}

/** Writes a text file through a temp file and a rename, creating its folders. */
export function writeText(folder: string, path: string, text: string): DashboardFile {
  return writeBytes(folder, path, Buffer.from(text, 'utf8'));
}

/** Writes bytes (`files.write` with `base64`) the same way as `writeText`. */
export function writeBytes(folder: string, path: string, data: Buffer): DashboardFile {
  if (data.length > DASHBOARD_FILE_LIMIT) throw new Error(`"${path}" is too big: a dashboard writes at most ${DASHBOARD_FILE_LIMIT / 1_000_000} MB at once.`);
  const full = resolvePath(folder, path, 'write');
  const existing = lstatSync(full, { throwIfNoEntry: false });
  if (existing?.isDirectory()) throw new Error(`"${path}" is a folder.`);
  mkdirSync(dirname(full), { recursive: true });
  const temp = `${full}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    writeFileSync(temp, data);
    replaceFile(temp, full, data);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
  const stats = statSync(full);
  return { path, size: stats.size, modifiedAt: Math.round(stats.mtimeMs) };
}

/** What a rename over a file gets on Windows while something (the app's own watcher, an antivirus) holds it open. */
const BUSY = new Set(['EPERM', 'EBUSY', 'EACCES']);
/** The waits between tries: about 0.3 s in all, then the in-place write. */
const RETRY_MS = [10, 20, 40, 80, 160];
const pause = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * Moves the written temp file over `full`. A rename that hits a busy file tries again with a short backoff; when it
 * still can't, `data` is written in place and the temp file removed. Any other error is thrown.
 */
export function replaceFile(temp: string, full: string, data: Buffer, rename: (from: string, to: string) => void = renameSync): void {
  for (const wait of [...RETRY_MS, null]) {
    try {
      rename(temp, full);
      return;
    } catch (error) {
      if (!BUSY.has((error as NodeJS.ErrnoException).code ?? '')) throw error;
      if (wait !== null) pause(wait);
    }
  }
  writeFileSync(full, data);
  rmSync(temp, { force: true });
}

/** Deletes one file. Folders stay: a dashboard deletes files one by one. */
export function deleteFile(folder: string, path: string): void {
  const full = resolvePath(folder, path, 'write');
  const stats = lstatSync(full, { throwIfNoEntry: false });
  if (!stats) throw new Error(`There is no "${path}" in the suite folder.`);
  if (!stats.isFile()) throw new Error(`"${path}" isn't a file; only files can be deleted.`);
  rmSync(full);
}

/**
 * A dashboard's `files.list` with `fields: true`: each document's fields added (frontmatter, then `meta.json`). Other
 * files, and a document that can't be read just now, come back as they were.
 */
export async function withFields(folder: string, files: DashboardFile[]): Promise<DashboardFile[]> {
  const result = [...files];
  for (let start = 0; start < files.length; start += PARALLEL) {
    await Promise.all(
      files.slice(start, start + PARALLEL).map(async (file, offset) => {
        if (!isDocument(file.path)) return;
        try {
          const { fields } = await readDocument(folder, file.path, FIELDS_BYTES);
          result[start + offset] = { ...file, fields };
        } catch {
          // Gone or half-written meanwhile: listed without fields.
        }
      }),
    );
  }
  return result;
}
