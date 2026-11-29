import { z } from 'zod';
import { SuiteId } from './suites';
import type { Contract } from './rpc';

/**
 * Export (M6d): one `<name>.dsuite` file, a zip holding the suite's definition, its data when asked, and
 * `dashagent-suite.json` with every file's sha256. Import checks every hash and refuses extra or missing files.
 */

export const SuiteExportManifest = z.object({
  format: z.literal(1),
  name: z.string(),
  exportedAt: z.number(),
  appVersion: z.string(),
  /** The suite's data (collections, bundle folders and `outputs:`) is included. */
  includeData: z.boolean(),
  /** Every file, by its path in the suite folder, to its sha256. */
  files: z.record(z.string(), z.string().regex(/^[0-9a-f]{64}$/)),
});
export type SuiteExportManifest = z.infer<typeof SuiteExportManifest>;

export const ExportResult = z.object({
  /** The written `.dsuite` file, an absolute path. */
  path: z.string(),
  bytes: z.number().int().nonnegative(),
  files: z.number().int().nonnegative(),
});
export type ExportResult = z.infer<typeof ExportResult>;

export const exportApi = {
  'suites.export': {
    params: z.object({ suiteId: SuiteId, includeData: z.boolean(), path: z.string().min(1).max(1000) }),
    result: ExportResult,
  },
} satisfies Contract;
export type ExportApi = typeof exportApi;
