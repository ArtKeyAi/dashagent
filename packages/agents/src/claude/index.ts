import type { AdapterContext, AgentAdapter } from '../adapter';

/** Placeholder until the Claude Code adapter lands (M2). Reports the agent as not installed. */
export function createClaudeAdapter(_context: AdapterContext): AgentAdapter {
  return {
    id: 'claude',
    name: 'Claude Code',
    detect: async () => ({ installed: false, path: null, version: null, source: null }),
    inspect: async () => ({ auth: { state: 'unknown', method: null, plan: null }, providers: [], usage: null, models: [] }),
    defaultTiers: () => null,
    installScript: () => null,
    signInScript: () => null,
    start: async () => {
      throw new Error('Claude Code support isn\'t built yet.');
    },
  };
}
