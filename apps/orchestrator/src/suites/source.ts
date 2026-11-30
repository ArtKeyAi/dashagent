import { ImportSource, MarketOrigin, SourceKind, type SuiteSource } from '@dashagent/types';
import { z } from 'zod';

/**
 * Where an imported suite came from (M4 "Where the source is recorded"): kept on its registry entry in app data,
 * never in the suite folder. The upstream snapshot commit is the base of an update's three-way merge.
 */
/** An outside file or skill folder: where it was (relative to the source folder), where it lands, and its content hash. */
export const OutsideRecord = z.object({
  from: z.string(),
  to: z.string(),
  kind: z.enum(['file', 'skill', 'package']).optional(),
  hash: z.string(),
});
export type OutsideRecord = z.infer<typeof OutsideRecord>;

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
  /** A hash of the folder the import read: with the same outside hashes and importer version, "up to date". */
  hash: z.string(),
  importedAt: z.number(),
  updatedAt: z.number().nullable(),
  /** The commit on `refs/dashagent/upstream` holding the last import's files. */
  upstream: z.string(),
  /** Each agent's native files and `CLAUDE.md`, regenerated (never merged) on update. */
  generated: z.array(z.string()),
  /**
   * Import gaps: the importer's format version (`IMPORTER_VERSION`). An update whose source is unchanged still
   * re-imports when it differs; a record without it is from before outside files and MCP needs.
   */
  importer: z.number().int().optional(),
  /** Every outside file offered at the import (switched off or not), with a hash of what was copied. */
  outside: z.array(OutsideRecord).optional(),
  /**
   * The accepted draft: an update's baseline, so step ids and agent names stay. Kept loose (checked with `Draft` when
   * used), so a draft from another importer version never makes the registry unreadable.
   */
  draft: z.unknown().optional(),
  /** The folder on this computer the files came from (a folder, or a marketplace's plugin folder); null for others. */
  sourceDir: z.string().nullable().optional(),
  /** The repo root above `sourceDir` (where `.gitignore` rules, outside files and project values are looked for). */
  repoRoot: z.string().nullable().optional(),
  /** M8: installed from the marketplace: its slug and the version the folder holds. Its updates come from there. */
  market: MarketOrigin.optional(),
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
      /** Import gaps: what an undo puts back, so "up to date" compares with the import the folder holds again. */
      previousImporter: z.number().int().nullable().optional(),
      previousOutside: z.array(OutsideRecord).nullable().optional(),
      previousDraft: z.unknown().optional(),
      /** M8: the marketplace version before the update, so an undo says which version the folder holds again. */
      previousMarket: MarketOrigin.nullable().optional(),
    })
    .nullable(),
});
export type SourceRecord = z.infer<typeof SourceRecord>;

/** The source as `SuiteDetail.source` shows it. */
export function suiteSource(record: SourceRecord | undefined): SuiteSource | null {
  if (!record) return null;
  return {
    kind: record.kind,
    label: record.label,
    ref: record.ref,
    plugin: record.plugin,
    importedAt: record.importedAt,
    updatedAt: record.updatedAt,
    canUndoUpdate: record.update !== null,
    market: record.market ?? null,
  };
}
