import { readFileSync, statSync } from 'node:fs';
import { globProblem } from '@dashagent/dashboard/check';
import { existingPath, listFiles } from '@dashagent/host';
import type { ToolKind } from '@dashagent/types';
import { z } from 'zod';
import { inputSchema, type BridgeTool } from '../../bridge';

/**
 * M6d: an edit session's own tools for reading its staging folder, `read_file` and `list_files`. The session refuses
 * every command, and Codex on Windows reads files only through PowerShell, so without these it reads nothing. Each
 * path passes the dashboards' checks (relative, no `..`, then realpath inside the folder), and what comes back is capped.
 */

/** The most characters one `read_file` returns, as whole lines: well under every agent's limit on a tool's result. */
export const READ_CHUNK = 16_000;
/** Files bigger than this aren't read. */
export const READ_FILE_LIMIT = 1_000_000;
/** The most paths one `list_files` returns. */
export const LIST_LIMIT = 300;

const ReadArgs = z.object({
  path: z.string().min(1).describe('The file, relative to this folder: AUTHORING.md, suite/suite.yaml, suite/dashboard/App.tsx.'),
  startLine: z.number().int().min(1).optional().describe('The first line to read (from 1). A long file comes in parts, and each part says where the next one starts.'),
});
const ListArgs = z.object({
  glob: z
    .string()
    .min(1)
    .optional()
    .describe('Which files, relative to this folder: suite/dashboard/** or **/*.tsx (`*` stays in one folder, `**` spans folders); a folder name lists everything under it. Every file when left out.'),
});

/** A path as the agent may write it (`.\suite\x`, `./suite/x`, `suite/`), checked for what reading never allows. */
function relativePath(raw: string): string {
  const path = raw.trim().replaceAll('\\', '/').replace(/^(?:\.\/)+/, '').replace(/\/+$/, '');
  if (path.startsWith('/') || /^[a-z]:/i.test(path)) throw new Error(`"${raw}" is absolute: give the path relative to this folder, such as suite/suite.yaml.`);
  if (path.split('/').includes('..')) throw new Error(`"${raw}" leads out of this folder: only its own files can be read.`);
  return path;
}

/** The checks' own words say "the suite folder"; here the folder is the one around `suite/`. */
const here = (error: unknown) => new Error((error instanceof Error ? error.message : String(error)).replaceAll('the suite folder', 'this folder'));

/** A text in parts of whole lines, at most `READ_CHUNK` characters each, the range said first and last. */
function part(path: string, text: string, startLine: number): string {
  if (startLine === 1 && text.length <= READ_CHUNK) return text || `${path} is empty.`;
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  const total = lines.length;
  if (startLine > total) throw new Error(`${path} has ${total} line${total === 1 ? '' : 's'}.`);
  let end = startLine - 1;
  let size = 0;
  while (end < total && (end === startLine - 1 || size + lines[end]!.length + 1 <= READ_CHUNK)) size += lines[end++]!.length + 1;
  let body = lines.slice(startLine - 1, end).join('\n');
  const cut = body.length > READ_CHUNK;
  if (cut) body = body.slice(0, READ_CHUNK);
  const rest = end < total ? ` Call read_file with startLine ${end + 1} for the rest.` : ' That is the end of the file.';
  const note = `[${path}: line${end - startLine > 0 ? `s ${startLine}–${end}` : ` ${startLine}`} of ${total}${cut ? `, cut at ${READ_CHUNK} characters` : ''}.${rest}]`;
  return `${note}\n${body}\n${note}`;
}

const sizeText = (bytes: number) => (bytes < 1000 ? `${bytes} B` : `${(bytes / 1000).toFixed(1)} KB`);

/**
 * `read_file` and `list_files` over `root`. `progress` hears each call as a tool call of that kind, for the job's
 * activity line. Read-only (`readOnlyHint`), so Codex doesn't ask before each call.
 */
export function readingTools(root: string, progress: (call: { kind: ToolKind; title: string }) => void): BridgeTool[] {
  const readFile: BridgeTool = {
    name: 'read_file',
    description:
      "Reads a text file in this folder (use it instead of Get-Content, cat or any command: commands are refused). A long file comes in parts of whole lines: each part says which lines it holds and the startLine of the next; read on until the end.",
    inputSchema: inputSchema(ReadArgs),
    annotations: { readOnlyHint: true },
    async run(args) {
      const parsed = ReadArgs.safeParse(args);
      if (!parsed.success) throw new Error(`The arguments are invalid:\n${z.prettifyError(parsed.error)}`);
      const path = relativePath(parsed.data.path);
      if (!path) throw new Error('Name a file: list them with list_files.');
      progress({ kind: 'read', title: path });
      let full: string;
      try {
        full = existingPath(root, path);
      } catch (error) {
        throw here(error);
      }
      const stats = statSync(full);
      if (stats.isDirectory()) throw new Error(`${path} is a folder: list its files with list_files.`);
      if (stats.size > READ_FILE_LIMIT) throw new Error(`${path} is too big to read (${sizeText(stats.size)}; the limit is ${sizeText(READ_FILE_LIMIT)}).`);
      const text = readFileSync(full, 'utf8').replace(/^﻿/, '');
      if (text.includes('\0')) throw new Error(`${path} isn't a text file.`);
      return part(path, text, parsed.data.startLine ?? 1);
    },
  };
  const listFilesTool: BridgeTool = {
    name: 'list_files',
    description: 'Lists the files in this folder, or those a glob matches, with their sizes (use it instead of Get-ChildItem, ls or any command: commands are refused).',
    inputSchema: inputSchema(ListArgs),
    annotations: { readOnlyHint: true },
    async run(args) {
      const parsed = ListArgs.safeParse(args);
      if (!parsed.success) throw new Error(`The arguments are invalid:\n${z.prettifyError(parsed.error)}`);
      const given = parsed.data.glob === undefined ? '' : relativePath(parsed.data.glob);
      const glob = given && !/[*?]/.test(given) ? `${given}/**` : given;
      const problem = glob ? globProblem(glob) : null;
      if (problem) throw here(problem);
      progress({ kind: 'search', title: glob || '**' });
      const files = listFiles(root, glob || undefined).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
      if (files.length === 0) return glob ? `No files match ${glob}.` : 'This folder has no files.';
      const shown = files.slice(0, LIST_LIMIT).map((file) => `${file.path} (${sizeText(file.size)})`);
      if (files.length > LIST_LIMIT) shown.push(`[The first ${LIST_LIMIT} of ${files.length} files: narrow the list with a glob.]`);
      return shown.join('\n');
    },
  };
  return [readFile, listFilesTool];
}
