import type { AdapterContext, AgentAdapter } from '../adapter';

/** Placeholder until the Antigravity adapter lands (M2). Reports the agent as not installed. */
export function createAntigravityAdapter(_context: AdapterContext): AgentAdapter {
  return {
    id: 'antigravity',
    name: 'Antigravity',
    detect: async () => ({ installed: false, path: null, version: null, source: null }),
    inspect: async () => ({ auth: { state: 'unknown', method: null, plan: null }, providers: [], usage: null, models: [] }),
    defaultTiers: () => null,
    installScript: () => null,
    signInScript: () => null,
    start: async () => {
      throw new Error('Antigravity support isn\'t built yet.');
    },
  };
}
