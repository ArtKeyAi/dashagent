import { notBuilt, type HandlerGroup } from '../handlers';
import { createKeys } from './keys';
import type { Keychain } from '../keychain';
import type { SettingsStore } from '../settings';
import type { LaunchTerminal } from '../terminal';

/** The shared environment: keys, company basics, MCP servers and shared tools (M2 task 10). */

export type EnvironmentMethods =
  | 'keys.list'
  | 'keys.set'
  | 'keys.delete'
  | 'company.get'
  | 'company.set'
  | 'mcp.list'
  | 'mcp.search'
  | 'mcp.add'
  | 'mcp.remove'
  | 'mcp.test'
  | 'tools.check'
  | 'tools.install';

export interface EnvironmentDeps {
  settings: SettingsStore;
  keychain: Keychain;
  launchTerminal: LaunchTerminal;
}

export function createEnvironment({ settings, keychain }: EnvironmentDeps): HandlerGroup<EnvironmentMethods> {
  return {
    ...createKeys(settings, keychain),
    'company.get': () => notBuilt('company.get'),
    'company.set': () => notBuilt('company.set'),
    'mcp.list': () => notBuilt('mcp.list'),
    'mcp.search': () => notBuilt('mcp.search'),
    'mcp.add': () => notBuilt('mcp.add'),
    'mcp.remove': () => notBuilt('mcp.remove'),
    'mcp.test': () => notBuilt('mcp.test'),
    'tools.check': () => notBuilt('tools.check'),
    'tools.install': () => notBuilt('tools.install'),
  };
}
