import { createDispatcher, orchestratorApi } from '@dashagent/types';
import { version } from '../package.json';
import { createAgents } from './agents';
import { createEnvironment } from './env';
import type { Emit } from './handlers';
import type { Keychain } from './keychain';
import type { SettingsStore } from './settings';
import { launchTerminal as defaultLaunchTerminal, type LaunchTerminal } from './terminal';

export interface ServiceOptions {
  /** Called after the shutdown request has been answered and every agent has stopped. */
  onShutdown: () => void;
  emit: Emit;
  dataDir: string;
  settings: SettingsStore;
  keychain: Keychain;
  launchTerminal?: LaunchTerminal;
  now?: () => number;
}

/** Answers the app's requests. Returns a dispatcher (raw message in, response out) and a way to stop every agent. */
export function createService({
  onShutdown,
  emit,
  dataDir,
  settings,
  keychain,
  launchTerminal = defaultLaunchTerminal,
  now = Date.now,
}: ServiceOptions) {
  const startedAt = now();
  const agents = createAgents({ dataDir, settings, keychain, emit, launchTerminal });
  const environment = createEnvironment({ settings, keychain, launchTerminal });
  const { closeAll, ...agentHandlers } = agents;

  const dispatch = createDispatcher(orchestratorApi, {
    'system.info': () => ({
      version,
      pid: process.pid,
      nodeVersion: process.versions.node,
      platform: process.platform,
      arch: process.arch,
      uptimeMs: now() - startedAt,
    }),
    'system.shutdown': () => {
      // Let the answer go out, stop every agent this app started, then end.
      setTimeout(() => void closeAll().finally(onShutdown), 0);
      return {};
    },
    ...agentHandlers,
    ...environment,
  });

  return { dispatch, closeAll };
}
