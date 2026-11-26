import { closeSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathProblem } from '@dashagent/dashboard/check';
import { agentPath, agentUses, frontmatterTier, isGeneratedPath, isRecordPath, parseAgentFile } from '@dashagent/pipeline';
import type { AgentDetail, EditableFile } from '@dashagent/types';
import { fileBytes } from '../../dashboards/edits/staging';
import { existingPath, listFiles } from '../../dashboards/files';

/** The file editor's view of a pipeline folder (M6): every file, and why some can only be read. */

/** Bigger files open read only (and can't be saved from the editor). */
export const EDITOR_FILE_LIMIT = 1_000_000;
/** A NUL byte in this many first bytes marks a file as binary (as git does). */
const SNIFF_BYTES = 8 * 1024;

function isBinary(full: string): boolean {
  const handle = openSync(full, 'r');
  try {
    const buffer = Buffer.alloc(SNIFF_BYTES);
    return buffer.subarray(0, readSync(handle, buffer, 0, SNIFF_BYTES, 0)).includes(0);
  } finally {
    closeSync(handle);
  }
}

/** Why the editor can't change this file, or null. `collections` are the pipeline's declared collections. */
function readOnlyReason(path: string, full: string, size: number, collections: string[]): string | null {
  if (isGeneratedPath(path)) return 'The app generates this file for each agent.';
  if (isRecordPath(path, collections)) return 'A record log: records change through the records, not the file editor.';
  const problem = pathProblem(path, 'write');
  if (problem) return problem;
  if (size > EDITOR_FILE_LIMIT) return 'Over 1 MB, too big to edit here.';
  try {
    if (isBinary(full)) return 'A binary file.';
  } catch {
    return "It can't be read.";
  }
  return null;
}

/** Every file in the folder (not `.git` and other skipped folders), sorted by path. */
export function editableFiles(folder: string, collections: string[]): EditableFile[] {
  return listFiles(folder)
    .map((file) => ({ ...file, readOnly: readOnlyReason(file.path, join(folder, ...file.path.split('/')), file.size, collections) }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** One file for the editor. A binary or too large file comes back without its text. */
export function readEditableFile(folder: string, path: string, collections: string[]): { path: string; text: string; size: number; readOnly: string | null } {
  const full = existingPath(folder, path);
  const stats = statSync(full);
  if (!stats.isFile()) throw new Error(`"${path}" isn't a file.`);
  const readOnly = readOnlyReason(path, full, stats.size, collections);
  const unreadable = stats.size > EDITOR_FILE_LIMIT || readOnly === 'A binary file.';
  return { path, text: unreadable ? '' : readFileSync(full, 'utf8'), size: stats.size, readOnly };
}

/** An agent as the editor shows it, with the workflows that name it. */
export function agentDetail(folder: string, name: string): AgentDetail {
  const file = agentPath(name);
  const bytes = fileBytes(folder, file);
  if (bytes === null) throw new Error(`There is no ${file}.`);
  const parsed = parseAgentFile(bytes.toString('utf8'));
  if (!parsed.ok) throw new Error(`${file}${parsed.line ? `, line ${parsed.line}` : ''}: ${parsed.message}`);
  const manifest = fileBytes(folder, 'pipeline.yaml');
  return {
    name,
    file,
    description: parsed.frontmatter.description?.trim() || null,
    tier: frontmatterTier(parsed.frontmatter),
    instructions: parsed.body,
    usedBy: agentUses(manifest?.toString('utf8') ?? null, name),
  };
}
