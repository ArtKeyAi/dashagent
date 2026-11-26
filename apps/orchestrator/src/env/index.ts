import type { HandlerGroup } from '../handlers';
import type { Keychain } from '../keychain';
import type { SettingsStore } from '../settings';
import type { LaunchTerminal } from '../terminal';
import { createKeys, type KeyUses } from './keys';
import { createMcp } from './mcp';
import { createTools } from './tools';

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
  /** Which pipelines link each key, for `keys.list`. */
  keyUses?: KeyUses;
}

export function createEnvironment({ settings, keychain, launchTerminal, keyUses }: EnvironmentDeps): HandlerGroup<EnvironmentMethods> {
  return {
    ...createKeys(settings, keychain, keyUses),
    'company.get': () => settings.get().company,
    'company.set': async (company) => (await settings.update((current) => ({ ...current, company }))).company,
    ...createMcp(settings, keychain),
    ...createTools(launchTerminal),
  };
}
