import { capabilities, loadSuite } from '@dashagent/suite';
import type { CapabilityInfo } from '@dashagent/types';
import type { ServiceContext } from '../context';
import type { HandlerGroup } from '../handlers';
import { listedTools } from '.';

/**
 * M6d: `suites.capabilities`: the suite's subagents, actions and MCP tools with their gates. A server's tools come from
 * its last `tools/list` in this app session, else only the manifest's overrides name them. In Manual mode every gated
 * tool asks on every call.
 */
export function createCapabilityHandlers(context: ServiceContext): HandlerGroup<'suites.capabilities'> {
  return {
    'suites.capabilities': async ({ suiteId }): Promise<CapabilityInfo[]> => {
      const detail = await context.call('suites.get', { suiteId });
      const loaded = await loadSuite(detail.folder);
      if (!loaded.ok) throw new Error(`This suite can't load: ${loaded.problems.map((problem) => problem.message).join(' ')}`);
      const list = capabilities(loaded.suite, listedTools(context, suiteId));
      if (detail.settings.mode !== 'manual') return list;
      return list.map((item) => (item.kind === 'tool' && item.per ? { ...item, per: 'call' } : item));
    },
  };
}
