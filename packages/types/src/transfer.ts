import { z } from 'zod';
import { SuiteId } from './suites';
import type { Contract } from './rpc';

/**
 * Files from outside a suite (2026-12-03): the app brokers only the files the user picks in its own dialogs, or drops
 * on a dashboard. An import is copied into the suite's `inbox/`; an export is written where the user saves it. Nothing
 * here lets a dashboard or an agent name a path outside the suite folder: there is no open proxy to the disk.
 */

/** Where imported files land, in the suite folder. */
export const INBOX_FOLDER = 'inbox';
/** The most one imported file may be: bigger ones are refused, and nothing of that import is copied. */
export const IMPORT_FILE_LIMIT = 200_000_000;
/** The most files one import takes. */
export const IMPORT_FILES_MAX = 100;
/** The most one export of text or bytes carries (an export `from` a suite file is copied, at any size). */
export const EXPORT_DATA_LIMIT = 5_000_000;
/** Base64 of `EXPORT_DATA_LIMIT` bytes. */
export const EXPORT_BASE64_LIMIT = Math.ceil(EXPORT_DATA_LIMIT / 3) * 4;

/** File extensions, such as `csv` or `.pdf` (the dot is optional). Empty or left out: any file. */
export const FileAccept = z.array(z.string().regex(/^\.?[A-Za-z0-9]{1,10}$/, 'an extension such as "csv" or ".pdf"')).max(30);

/** A file copied into the suite: its path in the folder, the name it had, its size in bytes and its type. */
export const ImportedFile = z.object({
  path: z.string(),
  name: z.string(),
  size: z.number().int().nonnegative(),
  type: z.string(),
});
export type ImportedFile = z.infer<typeof ImportedFile>;

/** The Open dialog: which extensions it offers, one file or several, and its title. */
export const ImportOptions = z.object({
  accept: FileAccept.optional(),
  multiple: z.boolean().optional(),
  title: z.string().max(200).optional(),
});
export type ImportOptions = z.infer<typeof ImportOptions>;

/** The name the Save dialog suggests: a file name, not a path. */
export const ExportName = z.string().min(1).max(200).regex(/^[^/\\]+$/, 'a file name, without folders');

const exportFields = {
  name: ExportName,
  text: z.string().max(EXPORT_DATA_LIMIT).optional(),
  base64: z.string().max(EXPORT_BASE64_LIMIT).optional(),
  from: z.string().min(1).max(500).optional(),
};
const oneSource = [
  (source: { text?: string; base64?: string; from?: string }) =>
    [source.text, source.base64, source.from].filter((part) => part !== undefined).length === 1,
  { message: 'Give exactly one of text, base64 (bytes) or from (a file of the suite folder).' },
] as const;

/** What an export writes, exactly one of: text (UTF-8), bytes (`base64`), or a file of the suite folder (`from`). */
export const ExportSource = z.object(exportFields).refine(...oneSource);
export type ExportSource = z.infer<typeof ExportSource>;

/** The orchestrator asks main for a dialog on the chat's behalf (`suites.importFiles`, `suites.exportFile`). */
export const FilesAsk = z.discriminatedUnion('kind', [
  ImportOptions.extend({ kind: z.literal('import'), requestId: z.string(), suiteId: SuiteId }),
  z.object({
    kind: z.literal('export'),
    requestId: z.string(),
    suiteId: SuiteId,
    name: ExportName,
    text: z.string().max(EXPORT_DATA_LIMIT).optional(),
    from: z.string().min(1).max(500).optional(),
  }),
]);
export type FilesAsk = z.infer<typeof FilesAsk>;

export const transferApi = {
  /**
   * The chat's import: the app shows its Open dialog and copies what the user picks into the suite's `inbox/`.
   * `waiting` when the dialog is still up after the tool stopped waiting.
   */
  'suites.importFiles': {
    params: ImportOptions.extend({ suiteId: SuiteId }),
    result: z.object({ status: z.enum(['imported', 'cancelled', 'waiting']), files: z.array(ImportedFile) }),
  },
  /** The chat's export: the app shows its Save dialog and writes `text`, or copies `from` (a suite file), there. */
  'suites.exportFile': {
    params: z.object({
      suiteId: SuiteId,
      name: ExportName,
      text: z.string().max(EXPORT_DATA_LIMIT).optional(),
      from: z.string().min(1).max(500).optional(),
    }),
    result: z.object({ status: z.enum(['exported', 'cancelled', 'waiting']), path: z.string().nullable() }),
  },
  /** Main only: copies files the user picked or dropped into the suite's `inbox/`. Never a chat tool. */
  'system.importFiles': {
    params: z.object({ suiteId: SuiteId, sources: z.array(z.string().min(1).max(4000)).min(1).max(IMPORT_FILES_MAX), accept: FileAccept.optional() }),
    result: z.array(ImportedFile),
  },
  /** Main's answer to a `files.ask` event: an error, or what was imported or where the export went (null: cancelled). */
  'system.filesDone': {
    params: z.object({
      requestId: z.string().min(1).max(100),
      error: z.string().max(2000).nullable(),
      imported: z.array(ImportedFile).nullable(),
      exported: z.string().nullable(),
    }),
    result: z.object({}),
  },
} satisfies Contract;
export type TransferApi = typeof transferApi;

/** Main's own: the dialogs, and open or reveal for what an export wrote. The host relays a dashboard's calls here. */
export const transferAppApi = {
  /** The Open dialog, then the picks copied into `inbox/`. An empty list when the user cancels. */
  'files.import': { params: ImportOptions.extend({ suiteId: SuiteId }), result: z.array(ImportedFile) },
  /** Files dropped on a dashboard, by their paths on disk (from the drop itself), copied into `inbox/`. */
  'files.importPaths': {
    params: z.object({ suiteId: SuiteId, paths: z.array(z.string().min(1).max(4000)).min(1).max(IMPORT_FILES_MAX), accept: FileAccept.optional() }),
    result: z.array(ImportedFile),
  },
  /** The Save dialog, then the export written there. Null when the user cancels. */
  'files.export': { params: z.object({ ...exportFields, suiteId: SuiteId }).refine(...oneSource), result: z.object({ path: z.string().nullable() }) },
  /** Opens a file this suite's export wrote, in its default app. Any other path is refused. */
  'files.openExported': { params: z.object({ suiteId: SuiteId, path: z.string().min(1).max(4000) }), result: z.object({}) },
  /** Shows a file this suite's export wrote in Explorer, Finder or the file manager. Any other path is refused. */
  'files.revealExported': { params: z.object({ suiteId: SuiteId, path: z.string().min(1).max(4000) }), result: z.object({}) },
} satisfies Contract;
