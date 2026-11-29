import { RpcError } from '@dashagent/types';
import type { ServiceContext } from '../context';
import type { HandlerGroup } from '../handlers';

/** M6d: `actions.list` and `actions.run` (task 2: `callAction` serves \`actions.run\` with the caller's origin). */
export function createActionHandlers(context: ServiceContext): HandlerGroup<'actions.list' | 'actions.run'> {
  void context;
  return {
    'actions.list': () => {
      throw new RpcError('not_implemented', 'actions.list: not implemented (M6d task 2)');
    },
    'actions.run': () => {
      throw new RpcError('not_implemented', 'actions.run: not implemented (M6d task 2)');
    },
  };
}
