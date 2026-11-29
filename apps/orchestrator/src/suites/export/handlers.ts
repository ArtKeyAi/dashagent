import { RpcError } from '@dashagent/types';
import type { ServiceContext } from '../../context';
import type { HandlerGroup } from '../../handlers';

/** M6d: `suites.export`: More → Export suite writes one `.dsuite` file (task 7, with `exportSuite`). */
export function createExportHandlers(context: ServiceContext): HandlerGroup<'suites.export'> {
  void context;
  return {
    'suites.export': () => {
      throw new RpcError('not_implemented', 'suites.export: not implemented (M6d task 7)');
    },
  };
}
