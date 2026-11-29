import type { ServiceContext } from '../../context';
import type { HandlerGroup } from '../../handlers';
import { exportSuite } from './index';

/** M6d: `suites.export`: More → Export suite (and the chat) write one `.dsuite` file. */
export function createExportHandlers(context: ServiceContext): HandlerGroup<'suites.export'> {
  return {
    'suites.export': ({ suiteId, includeData, path }) => exportSuite(context, suiteId, includeData, path),
  };
}
