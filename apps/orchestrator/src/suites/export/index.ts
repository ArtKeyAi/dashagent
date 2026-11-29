import type { ExportResult } from '@dashagent/types';
import type { ServiceContext } from '../../context';

/**
 * M6d: writes one `<name>.dsuite` file (a zip made with fflate): the suite's definition, its data when asked, and
 * `dashagent-suite.json` with every file's sha256. Never keys, sign-ins, run history, `.git` or the agents' native
 * copies. Filled by task 7.
 */
export async function exportSuite(ctx: ServiceContext, suiteId: string, includeData: boolean, path: string): Promise<ExportResult> {
  void ctx;
  void suiteId;
  void includeData;
  void path;
  throw new Error('not implemented (M6d task 7)');
}
