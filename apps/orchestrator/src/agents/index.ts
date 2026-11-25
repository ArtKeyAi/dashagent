import { notBuilt, type Emit, type HandlerGroup } from '../handlers';
import type { Keychain } from '../keychain';
import type { SettingsStore } from '../settings';
import type { LaunchTerminal } from '../terminal';

/** Agents, onboarding and test sessions (M2 task 11). */

export type AgentMethods =
  | 'agents.list'
  | 'agents.scan'
  | 'agents.install'
  | 'agents.signIn'
  | 'agents.connect'
  | 'agents.setDefault'
  | 'agents.setTiers'
  | 'agents.usage'
  | 'session.start'
  | 'session.answer'
  | 'session.stop';

export interface AgentsDeps {
  dataDir: string;
  settings: SettingsStore;
  keychain: Keychain;
  emit: Emit;
  launchTerminal: LaunchTerminal;
}

export function createAgents(_deps: AgentsDeps): HandlerGroup<AgentMethods> & { closeAll(): Promise<void> } {
  return {
    'agents.list': () => notBuilt('agents.list'),
    'agents.scan': () => notBuilt('agents.scan'),
    'agents.install': () => notBuilt('agents.install'),
    'agents.signIn': () => notBuilt('agents.signIn'),
    'agents.connect': () => notBuilt('agents.connect'),
    'agents.setDefault': () => notBuilt('agents.setDefault'),
    'agents.setTiers': () => notBuilt('agents.setTiers'),
    'agents.usage': () => notBuilt('agents.usage'),
    'session.start': () => notBuilt('session.start'),
    'session.answer': () => notBuilt('session.answer'),
    'session.stop': () => notBuilt('session.stop'),
    closeAll: async () => {},
  };
}
