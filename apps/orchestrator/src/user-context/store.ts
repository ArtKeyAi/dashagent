import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { skipReason } from '@dashagent/importer';
import { CONTEXT_FILES_DIR, CONTEXT_ITEMS_FILE, CONTEXT_NOTES_FILE, readContextItems, type StoredContextItem } from '@dashagent/pipeline';
import type { ContextItem } from '@dashagent/types';
import { shortId } from '../pipelines/store';
import { writeJsonAtomic } from '../runs/files';

/**
 * One context scope's folder (M6c): `notes.md`, `items.json` and `files/<name>`, each file keeping its own name (on a
 * clash, `name (2).ext`). Plain functions over the folder; the service decides which folder, and who may write.
 */

/** The most a context file may be. */
export const FILE_LIMIT = 5 * 1024 * 1024;

/** Text whatever its bytes look like (as long as there's no NUL byte). */
const TEXT_EXTENSIONS = new Set([
  'md', 'mdx', 'markdown', 'txt', 'text', 'csv', 'tsv', 'json', 'jsonl', 'yaml', 'yml', 'xml', 'html', 'htm', 'log', 'ini',
  'toml', 'cfg', 'conf', 'rst', 'adoc', 'org', 'tex', 'srt', 'vtt', 'sql',
]);
/** Kept as they are in a pipeline's or a step's context; steps read them by path. */
const BINARY_EXTENSIONS = new Set(['pdf', 'png', 'jpg', 'jpeg', 'gif', 'webp']);

const extensionOf = (name: string) => extname(name).slice(1).toLowerCase();

function isUtf8(bytes: Uint8Array): boolean {
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether a file can go into this scope's context, and as text or not. Throws with the plain reason when it can't:
 * a credential file (by name, as imports leave them out), or anything that is neither text, a PDF nor an image. The
 * app-wide context takes text only.
 */
export function classifyFile(name: string, bytes: Uint8Array, appWide: boolean): { text: boolean } {
  const secret = skipReason(name, false);
  if (secret) throw new Error(`${name} looks like a ${secret}, which never goes into context.`);
  if (bytes.byteLength > FILE_LIMIT) throw new Error(`${name} is over 5 MB, the most a context file can be.`);
  const extension = extensionOf(name);
  if (BINARY_EXTENSIONS.has(extension)) {
    if (appWide) {
      throw new Error(
        `The app-wide context takes text files only: ${name} would have to be read by path, and app-wide files live outside every pipeline's folder. Add it to a pipeline's or a step's context instead.`,
      );
    }
    return { text: false };
  }
  if (!bytes.includes(0) && (TEXT_EXTENSIONS.has(extension) || isUtf8(bytes))) return { text: true };
  throw new Error(
    appWide
      ? `${name} isn't a text file, and the app-wide context takes text files only.`
      : `${name} isn't text, a PDF or an image (PNG, JPG, GIF or WebP), so it can't be context.`,
  );
}

/** File names Windows reserves, with or without an extension. */
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
/** Names stay short: Windows limits a path's length, and steps' context sits deep in the pipeline folder. */
const NAME_LIMIT = 80;

/** A name that is safe as one file name on every platform, close to the one given. */
export function safeFileName(name: string): string {
  let clean = basename(name.replaceAll('\\', '/'))
    .normalize('NFC')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
    .trim()
    .replace(/[. ]+$/, '');
  if (clean === '') clean = 'file';
  if (RESERVED.test(clean)) clean = `_${clean}`;
  if (clean.length > NAME_LIMIT) {
    const extension = extname(clean).slice(0, 12);
    clean = `${clean.slice(0, NAME_LIMIT - extension.length).replace(/[. ]+$/, '')}${extension}`;
  }
  return clean;
}

/** `name`, or `name (2).ext`, `name (3).ext`… when it's taken. Compared ignoring case, as Windows does. */
export function uniqueName(name: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map((item) => item.toLowerCase()));
  if (!used.has(name.toLowerCase())) return name;
  const extension = extname(name);
  const stem = name.slice(0, name.length - extension.length);
  for (let n = 2; ; n += 1) {
    const candidate = `${stem} (${n})${extension}`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
}

/** A page's file name from its title: `bhived-docs.md`. */
export function pageFileName(title: string): string {
  const slug = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  return `${slug || 'page'}.md`;
}

export interface StoredScope {
  notes: string;
  items: StoredContextItem[];
}

export function readScope(dir: string): StoredScope {
  let notes = '';
  try {
    notes = readFileSync(join(dir, CONTEXT_NOTES_FILE), 'utf8').replace(/^﻿/, '');
  } catch {
    notes = '';
  }
  return { notes, items: readContextItems(dir) };
}

export function saveItems(dir: string, items: StoredContextItem[]): void {
  writeJsonAtomic(join(dir, CONTEXT_ITEMS_FILE), { version: 1, items });
}

/** Writes the notes; blank notes remove the file. */
export function writeNotes(dir: string, notes: string): void {
  const file = join(dir, CONTEXT_NOTES_FILE);
  if (notes.trim() === '') return void rmSync(file, { force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, notes);
}

/** The names in use: the items' files and whatever else is in `files/`. */
function takenNames(dir: string, items: StoredContextItem[]): string[] {
  let onDisk: string[] = [];
  try {
    onDisk = readdirSync(join(dir, CONTEXT_FILES_DIR));
  } catch {
    onDisk = [];
  }
  return [...items.map((item) => item.file.slice(CONTEXT_FILES_DIR.length + 1)), ...onDisk];
}

/** Where an item's file goes: `files/<name>`, with the name made safe and unique in the scope. */
export function freeFile(dir: string, items: StoredContextItem[], name: string): string {
  return `${CONTEXT_FILES_DIR}/${uniqueName(safeFileName(name), takenNames(dir, items))}`;
}

export interface NewItem {
  kind: StoredContextItem['kind'];
  /** The file name to keep (made safe and unique). */
  fileName: string;
  /** The item's name; the stored file's name when left out. */
  name?: string;
  data: Uint8Array | string;
  source: string | null;
  text: boolean;
  fetchedAt: number | null;
}

/** Copies an item in. Returns it and the paths written, relative to the scope's folder. */
export function addItem(dir: string, input: NewItem, now: number): { item: StoredContextItem; paths: string[] } {
  const items = readContextItems(dir);
  const file = freeFile(dir, items, input.fileName);
  const data = typeof input.data === 'string' ? Buffer.from(input.data, 'utf8') : input.data;
  mkdirSync(join(dir, CONTEXT_FILES_DIR), { recursive: true });
  writeFileSync(join(dir, file), data);
  const item: StoredContextItem = {
    id: shortId((id) => items.some((existing) => existing.id === id)),
    kind: input.kind,
    name: input.name ?? file.slice(CONTEXT_FILES_DIR.length + 1),
    file,
    source: input.source,
    size: data.byteLength,
    text: input.text,
    addedAt: now,
    fetchedAt: input.fetchedAt,
  };
  saveItems(dir, [...items, item]);
  return { item, paths: [CONTEXT_ITEMS_FILE, file] };
}

export function findItem(dir: string, itemId: string): StoredContextItem {
  const item = readContextItems(dir).find((candidate) => candidate.id === itemId);
  if (!item) throw new Error(`There is no item ${itemId} in this context.`);
  return item;
}

/** Replaces an item's file and facts (a refreshed page). */
export function replaceItem(dir: string, itemId: string, data: string, changes: Partial<Pick<StoredContextItem, 'name' | 'fetchedAt'>>): { item: StoredContextItem; paths: string[] } {
  const items = readContextItems(dir);
  const index = items.findIndex((candidate) => candidate.id === itemId);
  if (index === -1) throw new Error(`There is no item ${itemId} in this context.`);
  const bytes = Buffer.from(data, 'utf8');
  const item = { ...items[index]!, ...changes, size: bytes.byteLength };
  writeFileSync(join(dir, item.file), bytes);
  items[index] = item;
  saveItems(dir, items);
  return { item, paths: [CONTEXT_ITEMS_FILE, item.file] };
}

/** Takes an item out, with its file. */
export function removeItem(dir: string, itemId: string): { item: StoredContextItem; paths: string[] } {
  const items = readContextItems(dir);
  const item = items.find((candidate) => candidate.id === itemId);
  if (!item) throw new Error(`There is no item ${itemId} in this context.`);
  rmSync(join(dir, item.file), { force: true });
  saveItems(dir, items.filter((candidate) => candidate !== item));
  return { item, paths: [CONTEXT_ITEMS_FILE, item.file] };
}

/** An item as the API shows it: without where its copy is. */
export function itemView({ file: _file, ...item }: StoredContextItem): ContextItem {
  return item;
}
