import { realpathSync, statSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { isAbsolute, join, relative } from 'node:path';
import { DASHBOARD_FILE_LIMIT, type DocumentInfo } from '@dashagent/types';
import { isMap, parseDocument } from 'yaml';
import { splitFrontMatter } from './run/app-files';

/**
 * M6d layer 1: any document read with its fields. YAML frontmatter is split from the body, and a sibling `meta.json`
 * (or `<name>.meta.json`) is merged over it (`meta.json` wins). Only text documents (Markdown, plain text) have
 * fields; any other file reads as its text with none. A half-written or broken frontmatter or sidecar reads as no
 * fields, never as an error, because runs write these files while dashboards read them.
 */

const DOCUMENT = /\.(md|markdown|mdx|txt)$/i;
const SIDECAR = /(^|\/)([^/]*\.)?meta\.json$/i;

/** A file that can carry fields: Markdown or plain text, and not a sidecar. */
export const isDocument = (path: string): boolean => DOCUMENT.test(path);

/** The sidecars merged over a document's frontmatter, in order: the folder's `meta.json`, then `<name>.meta.json`. */
export function sidecarsOf(path: string): string[] {
  const slash = path.lastIndexOf('/');
  const folder = path.slice(0, slash + 1);
  const name = path.slice(slash + 1).replace(/\.[^.]+$/, '');
  return [`${folder}meta.json`, `${folder}${name}.meta.json`];
}

/**
 * The absolute path of `path` inside `folder`, or an error: no absolute paths, no `..`, and no link that leads out.
 * Null when the file doesn't exist.
 */
export function pathInside(folder: string, path: string): string | null {
  const clean = path.replaceAll('\\', '/');
  if (/^([A-Za-z]:|\/)/.test(clean) || clean.split('/').includes('..')) throw new Error(`"${path}" isn't inside the suite folder.`);
  const full = join(folder, ...clean.split('/'));
  let real: string;
  try {
    real = realpathSync.native(full);
  } catch {
    return null;
  }
  const rest = relative(realpathSync.native(folder), real);
  if (rest.startsWith('..') || isAbsolute(rest)) throw new Error(`"${path}" leads outside the suite folder.`);
  return full;
}

/** A YAML frontmatter's top-level keys; anything that isn't a map (or doesn't parse) reads as none. */
export function frontMatterFields(yaml: string | null): Record<string, unknown> {
  if (yaml === null) return {};
  try {
    const doc = parseDocument(yaml);
    if (doc.errors.length > 0 || !isMap(doc.contents)) return {};
    return doc.toJSON() as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** A JSON object's keys (a UTF-8 BOM is fine); anything else, or a half-written file, reads as none. */
export function jsonFields(text: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text.replace(/^﻿/, ''));
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The first `maxBytes` of a file as UTF-8 without its BOM, whether there was more, and when it changed. */
export async function readHead(full: string, maxBytes: number): Promise<{ text: string; truncated: boolean; modifiedAt: number }> {
  const handle = await open(full, 'r');
  try {
    const stats = await handle.stat();
    if (!stats.isFile()) throw new Error('not a file');
    const length = Math.min(stats.size, maxBytes);
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, 0);
    return { text: buffer.subarray(0, bytesRead).toString('utf8').replace(/^﻿/, ''), truncated: stats.size > length, modifiedAt: Math.round(stats.mtimeMs) };
  } finally {
    await handle.close();
  }
}

/** A sidecar's fields and when it changed, or null when it's missing (or leads out of the folder). */
export async function readSidecar(folder: string, path: string): Promise<{ fields: Record<string, unknown>; modifiedAt: number } | null> {
  try {
    const full = pathInside(folder, path);
    if (!full) return null;
    const { text, modifiedAt } = await readHead(full, DASHBOARD_FILE_LIMIT);
    return { fields: jsonFields(text), modifiedAt };
  } catch {
    return null;
  }
}

export async function readDocument(folder: string, path: string, maxBytes: number = DASHBOARD_FILE_LIMIT): Promise<DocumentInfo> {
  const clean = path.replaceAll('\\', '/');
  const full = pathInside(folder, clean);
  if (!full || !statSync(full, { throwIfNoEntry: false })?.isFile()) throw new Error(`There is no file "${clean}" in the suite folder.`);
  const head = await readHead(full, Math.min(maxBytes, DASHBOARD_FILE_LIMIT));
  if (!isDocument(clean) || SIDECAR.test(clean)) return { path: clean, fields: {}, body: head.text, truncated: head.truncated, modifiedAt: head.modifiedAt };

  const { yaml, body } = splitFrontMatter(head.text);
  let fields = frontMatterFields(yaml);
  let modifiedAt = head.modifiedAt;
  for (const sidecar of sidecarsOf(clean)) {
    const read = await readSidecar(folder, sidecar);
    if (!read) continue;
    fields = { ...fields, ...read.fields };
    modifiedAt = Math.max(modifiedAt, read.modifiedAt);
  }
  return { path: clean, fields, body, truncated: head.truncated, modifiedAt };
}
