import {
  createAntigravityAdapter,
  createClaudeAdapter,
  createCodexAdapter,
  createOpenCodeAdapter,
  type AdapterContext,
  type AgentAdapter,
} from '@dashagent/agents';
import { createDispatcher, orchestratorApi, type AgentId } from '@dashagent/types';
import { version } from '../package.json';
import { createAgents } from './agents';
import { createEnvironment } from './env';
import { notBuilt, type Emit, type OrchestratorHandlers } from './handlers';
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
  /** Builds the agent adapters; tests pass fakes. */
  adapters?: (context: (agentId: AgentId) => AdapterContext) => AgentAdapter[];
  now?: () => number;
}

/** M3 methods whose tasks haven't landed yet. Each task replaces its own. */
const pendingMethods = [
  'pipelines.list',
  'pipelines.get',
  'pipelines.add',
  'pipelines.remove',
  'pipelines.update',
  'pipelines.optimize',
  'runs.start',
  'runs.stop',
  'runs.resume',
  'runs.list',
  'runs.get',
  'runs.answer',
  'runs.decide',
  'runs.feedback',
  'runs.undo',
  'runs.estimate',
  'chat.open',
  'chat.send',
  'chat.stop',
  'chat.answer',
  'chat.reset',
  'activity.list',
] as const;
const pending = Object.fromEntries(pendingMethods.map((method) => [method, () => notBuilt(method)])) as unknown as Pick<
  OrchestratorHandlers,
  (typeof pendingMethods)[number]
>;

/** The four agents, in build order (build-plan 2.3). */
export const realAdapters = (context: (agentId: AgentId) => AdapterContext): AgentAdapter[] => [
  createClaudeAdapter(context('claude')),
  createOpenCodeAdapter(context('opencode')),
  createCodexAdapter(context('codex')),
  createAntigravityAdapter(context('antigravity')),
];

/** Answers the app's requests. Returns a dispatcher (raw message in, response out) and a way to stop every agent. */
export function createService({
  onShutdown,
  emit,
  dataDir,
  settings,
  keychain,
  launchTerminal = defaultLaunchTerminal,
  adapters = realAdapters,
  now = Date.now,
}: ServiceOptions) {
  const startedAt = now();
  const agents = createAgents({ dataDir, settings, keychain, emit, launchTerminal, adapters });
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
    ...pending,
  });

  return { dispatch, closeAll };
}
