import { constants, mkdirSync, statSync } from 'node:fs';
import { copyFile, utimes } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { INBOX_FOLDER, IMPORT_FILE_LIMIT, IMPORT_FILES_MAX, type ImportedFile } from '@halfdesk/types';
import { resolvePath } from './files';

/**
 * Files from outside a suite (2026-12-03): what the user picked in the app's Open dialog or dropped on a dashboard,
 * copied into the suite's `inbox/`. Names are made safe and never overwrite: a second `report.pdf` lands as
 * `report (2).pdf`. Only the app calls this, with paths from the dialog or the drop; a dashboard never names one.
 */

/** Long names are cut, keeping the extension: Windows limits a whole path's length. */
const NAME_LIMIT = 80;
/** Names Windows reserves, with or without an extension. */
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
/** A name's extension: a dot, then 1 to 10 letters or digits. */
const EXTENSION = /\.[\p{L}\p{N}]{1,10}$/u;

/**
 * A file name that's safe in a suite folder on every platform and as a dashboard path: letters, digits, spaces and
 * `. _ - ( )`; anything else becomes `-`. No leading dot (a hidden file) and no trailing dot or space (Windows drops
 * them), never a reserved name, at most 80 characters with the extension kept.
 */
export function safeFileName(name: string): string {
  const cleaned = name
    .normalize('NFC')
    .replace(/[^\p{L}\p{M}\p{N} ._()-]+/gu, '-')
    .replace(/\s+/g, ' ')
    .replace(/-{2,}/g, '-')
    .replace(/^[\s.-]+/, '')
    .replace(/[\s.]+$/, '');
  const extension = EXTENSION.exec(cleaned)?.[0] ?? '';
  let stem = cleaned.slice(0, cleaned.length - extension.length).replace(/[\s.]+$/, '');
  if (!stem) stem = 'file';
  if (RESERVED.test(stem)) stem = `${stem}-file`;
  return `${stem.slice(0, NAME_LIMIT - extension.length).replace(/[\s.]+$/, '')}${extension}`;
}

/** The names to try for `name`, in order: `name`, then `stem (2).ext`, `stem (3).ext`… */
export function* candidateNames(name: string): Generator<string> {
  yield name;
  const extension = EXTENSION.exec(name)?.[0] ?? '';
  const stem = name.slice(0, name.length - extension.length);
  for (let n = 2; n < 10_000; n++) yield `${stem} (${n})${extension}`;
}

/** `["csv", ".PDF"]` → `["csv", "pdf"]`. */
const normalized = (accept: readonly string[]) => accept.map((extension) => extension.replace(/^\./, '').toLowerCase());

const megabytes = (bytes: number) =>
  bytes >= 1_000_000_000 ? `${Number((bytes / 1_000_000_000).toFixed(1))} GB` : `${Number((bytes / 1_000_000).toFixed(1))} MB`;

/**
 * Checks every source first: each must be a file, of an accepted type, at most `limit` bytes. One that isn't refuses
 * the whole import, with every reason, so nothing half-arrives.
 */
export function checkSources(sources: readonly string[], accept: readonly string[] = [], limit = IMPORT_FILE_LIMIT): { source: string; size: number }[] {
  if (sources.length > IMPORT_FILES_MAX) throw new Error(`That's ${sources.length} files: import at most ${IMPORT_FILES_MAX} at once.`);
  const allowed = normalized(accept);
  const problems: string[] = [];
  const checked = sources.map((source) => {
    const name = basename(source);
    const stats = statSync(source, { throwIfNoEntry: false });
    if (!stats) problems.push(`"${name}" isn't there any more.`);
    else if (!stats.isFile()) problems.push(`"${name}" is a folder: import the files in it.`);
    else if (allowed.length > 0 && !allowed.includes(extname(name).slice(1).toLowerCase())) {
      problems.push(`"${name}" isn't one of the types this asks for (${allowed.join(', ')}).`);
    } else if (stats.size > limit) {
      problems.push(`"${name}" is ${megabytes(stats.size)}: files up to ${megabytes(limit)} can be imported.`);
    }
    return { source, size: stats?.size ?? 0 };
  });
  if (problems.length > 0) throw new Error(`Nothing was imported. ${problems.join(' ')}`);
  return checked;
}

/**
 * Copies the sources into `<folder>/inbox/` and returns what landed, in order. The inbox is resolved like any dashboard
 * path, so a link can't lead it out of the folder. Each copy is exclusive: a name that's taken (even by a copy running
 * at the same moment) moves on to the next free one. A copy's time is the import's, so the inbox lists it first.
 */
export async function importFiles(folder: string, sources: readonly string[], accept: readonly string[] = [], limit = IMPORT_FILE_LIMIT): Promise<ImportedFile[]> {
  const checked = checkSources(sources, accept, limit);
  mkdirSync(resolvePath(folder, INBOX_FOLDER, 'write'), { recursive: true });
  const imported: ImportedFile[] = [];
  for (const { source, size } of checked) {
    const name = basename(source);
    for (const candidate of candidateNames(safeFileName(name))) {
      const path = `${INBOX_FOLDER}/${candidate}`;
      const target = resolvePath(folder, path, 'write');
      try {
        await copyFile(source, target, constants.COPYFILE_EXCL);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue;
        throw new Error(`Couldn't import "${name}" (${(error as NodeJS.ErrnoException).code ?? (error as Error).message}).`);
      }
      const now = new Date();
      await utimes(target, now, now).catch(() => {});
      imported.push({ path, name, size, type: fileType(name) });
      break;
    }
  }
  return imported;
}

const TYPES: Record<string, string> = {
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  txt: 'text/plain',
  md: 'text/markdown',
  json: 'application/json',
  xml: 'application/xml',
  html: 'text/html',
  htm: 'text/html',
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  heic: 'image/heic',
  svg: 'image/svg+xml',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  zip: 'application/zip',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ofx: 'application/x-ofx',
  qfx: 'application/x-qfx',
  qif: 'application/x-qif',
};

/** A file's type from its extension, `application/octet-stream` when it isn't a common one. */
export function fileType(name: string): string {
  return TYPES[extname(name).slice(1).toLowerCase()] ?? 'application/octet-stream';
}
