import { ImportSource, SourceKind, type PipelineSource } from '@dashagent/types';
import { z } from 'zod';

/**
 * Where an imported pipeline came from (M4 "Where the source is recorded"): kept on its registry entry in app data,
 * never in the pipeline folder. The upstream snapshot commit is the base of an update's three-way merge.
 */
export const SourceRecord = z.object({
  kind: SourceKind,
  /** The source in words: a path, a URL, a registry name (with " · plugin" for a marketplace's). */
  label: z.string(),
  /** How to fetch it again. Pasted MCP config keeps only the safe copy's scrubbed text. */
  location: ImportSource,
  /** The commit a GitHub source was read at. */
  ref: z.string().nullable(),
  /** A marketplace's plugin, or an Archon folder's workflow. */
  plugin: z.string().nullable(),
  /** A hash of the folder the import read: the same hash means "up to date". */
  hash: z.string(),
  importedAt: z.number(),
  updatedAt: z.number().nullable(),
  /** The commit on `refs/dashagent/upstream` holding the last import's files. */
  upstream: z.string(),
  /** Each agent's native files and `CLAUDE.md`, regenerated (never merged) on update. */
  generated: z.array(z.string()),
  /** The latest update from source, while it can be undone. */
  update: z
    .object({
      /** The "Update from source" commit; null when the update changed no file. */
      commit: z.string().nullable(),
      previousUpstream: z.string(),
      previousHash: z.string(),
      previousRef: z.string().nullable(),
      previousUpdatedAt: z.number().nullable(),
      previousGenerated: z.array(z.string()),
    })
    .nullable(),
});
export type SourceRecord = z.infer<typeof SourceRecord>;

/** The source as `PipelineDetail.source` shows it. */
export function pipelineSource(record: SourceRecord | undefined): PipelineSource | null {
  if (!record) return null;
  return {
    kind: record.kind,
    label: record.label,
    ref: record.ref,
    plugin: record.plugin,
    importedAt: record.importedAt,
    updatedAt: record.updatedAt,
    canUndoUpdate: record.update !== null,
  };
}
