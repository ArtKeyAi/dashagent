import { actionInfo, loadSuite } from '@dashagent/suite';
import type { ActionOrigin } from '@dashagent/types';
import type { CallOrigin, ServiceContext } from '../context';
import type { HandlerGroup } from '../handlers';
import { callAction } from './index';

/**
 * `actions.list` and `actions.run`. A dashboard's call arrives as your click (`origin: 'user'`, set in
 * `dashboards/call.ts`); the chat's says `agent` unless your own words started it.
 */

/** Who started an `actions.run` that doesn't say: the chat is its agent, a schedule is itself, the rest is you. */
const originOf = (caller: CallOrigin | undefined): ActionOrigin => (caller?.by === 'chat' ? 'agent' : caller?.by === 'schedule' ? 'schedule' : 'user');

export function createActionHandlers(context: ServiceContext): HandlerGroup<'actions.list' | 'actions.run'> {
  return {
    'actions.list': async ({ suiteId }) => {
      const { folder } = await context.call('suites.get', { suiteId });
      const loaded = await loadSuite(folder);
      if (!loaded.ok) throw new Error(`This suite doesn't load: ${loaded.problems.map((problem) => `${problem.file}: ${problem.message}`).join(' ')}`);
      return loaded.suite.actions.map(actionInfo);
    },
    'actions.run': (params, caller?: CallOrigin) =>
      callAction(context, {
        suiteId: params.suiteId,
        name: params.name,
        inputs: params.inputs,
        record: params.record ?? null,
        origin: params.origin ?? originOf(caller),
        caller: caller ?? { by: 'host' },
      }),
  };
}
