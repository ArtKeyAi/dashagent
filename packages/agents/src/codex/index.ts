import type { AdapterContext, AgentAdapter } from '../adapter';

/** Placeholder until the Codex adapter lands (M2). Reports the agent as not installed. */
export function createCodexAdapter(_context: AdapterContext): AgentAdapter {
  return {
    id: 'codex',
    name: 'Codex',
    detect: async () => ({ installed: false, path: null, version: null, source: null }),
    inspect: async () => ({ auth: { state: 'unknown', method: null, plan: null }, providers: [], usage: null, models: [] }),
    defaultTiers: () => null,
    installScript: () => null,
    signInScript: () => null,
    start: async () => {
      throw new Error('Codex support isn\'t built yet.');
    },
  };
}
