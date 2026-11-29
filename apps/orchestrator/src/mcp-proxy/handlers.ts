import { RpcError } from '@dashagent/types';
import type { ServiceContext } from '../context';
import type { HandlerGroup } from '../handlers';

/** M6d: `suites.capabilities`: the suite's subagents, actions and MCP tools with their gates (task 3). */
export function createCapabilityHandlers(context: ServiceContext): HandlerGroup<'suites.capabilities'> {
  void context;
  return {
    'suites.capabilities': () => {
      throw new RpcError('not_implemented', 'suites.capabilities: not implemented (M6d task 3)');
    },
  };
}
