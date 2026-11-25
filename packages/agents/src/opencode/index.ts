import type { AdapterContext, AgentAdapter } from '../adapter';

/** Placeholder until the OpenCode adapter lands (M2). Reports the agent as not installed. */
export function createOpenCodeAdapter(_context: AdapterContext): AgentAdapter {
  return {
    id: 'opencode',
    name: 'OpenCode',
    detect: async () => ({ installed: false, path: null, version: null, source: null }),
    inspect: async () => ({ auth: { state: 'unknown', method: null, plan: null }, providers: [], usage: null, models: [] }),
    defaultTiers: () => null,
    installScript: () => null,
    signInScript: () => null,
    start: async () => {
      throw new Error('OpenCode support isn\'t built yet.');
    },
  };
}
