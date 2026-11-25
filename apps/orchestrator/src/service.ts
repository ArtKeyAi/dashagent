import {
  createAntigravityAdapter,
  createClaudeAdapter,
  createCodexAdapter,
  createOpenCodeAdapter,
  type AdapterContext,
  type AgentAdapter,
} from '@dashagent/agents';
import {
  createDispatcher,
  orchestratorApi,
  type AgentId,
  type EventOf,
  type OrchestratorEvents,
} from '@dashagent/types';
import { version } from '../package.json';
import { createAgents } from './agents';
import { createEnvironment } from './env';
import { createActivity } from './activity';
import { createBridge, type Bridge } from './bridge';
import { createChatService } from './chat';
import type { ServiceContext } from './context';
import { notBuilt, type Emit, type OrchestratorHandlers } from './handlers';
import { createPipelineService } from './pipelines';
import type { Keychain } from './keychain';
import type { SettingsStore } from './settings';
import { launchTerminal as defaultLaunchTerminal, type LaunchTerminal } from './terminal';

export interface ServiceOptions {
  /** Called after the shutdown request has been answered and every agent has stopped. */
  onShutdown: () => void;
  emit: Emit;
  dataDir: string;
  /** Where pipeline folders live. */
  pipelinesDir: string;
  settings: SettingsStore;
  keychain: Keychain;
  launchTerminal?: LaunchTerminal;
  /** Builds the agent adapters; tests pass fakes. */
  adapters?: (context: (agentId: AgentId) => AdapterContext) => AgentAdapter[];
  now?: () => number;
}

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
  pipelinesDir,
  settings,
  keychain,
  launchTerminal = defaultLaunchTerminal,
  adapters = realAdapters,
  now = Date.now,
}: ServiceOptions) {
  const startedAt = now();

  // Events go to the app; services inside the orchestrator can listen too.
  const listeners = new Set<(event: EventOf<OrchestratorEvents>) => void>();
  const send: Emit = (event) => {
    emit(event);
    for (const listener of listeners) listener(event);
  };

  const activity = createActivity(send, now);
  const agents = createAgents({ dataDir, settings, keychain, emit: send, activity, launchTerminal, adapters });
  const environment = createEnvironment({ settings, keychain, launchTerminal });
  const { closeAll: closeAgents, registry, ...agentHandlers } = agents;

  let bridge: Promise<Bridge> | null = null;

  // Set once every handler exists, so a service can call another through `context.call`.
  let handlers: OrchestratorHandlers | null = null;
  const context: ServiceContext = {
    dataDir,
    pipelinesDir,
    settings,
    keychain,
    emit: send,
    on(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    registry,
    activity,
    bridge: () => (bridge ??= createBridge()),
    async call(method, params) {
      if (!handlers) throw new Error('The orchestrator is still starting.');
      const parsed = orchestratorApi[method].params.parse(params);
      const handler = handlers[method] as (params: unknown) => unknown;
      return orchestratorApi[method].result.parse(await handler(parsed)) as never;
    },
  };
  const { closeAll: closePipelines, ...pipelineHandlers } = createPipelineService(context);
  const { closeAll: closeChats, ...chatHandlers } = createChatService(context);
  const closeAll = async () => {
    await Promise.all([closeChats(), closePipelines(), closeAgents()]);
    await bridge?.then((started) => started.stop()).catch(() => {});
  };

  const all: OrchestratorHandlers = {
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
    ...pipelineHandlers,
    ...chatHandlers,
    // The import service (M4 task 8).
    'pipelines.setup': () => notBuilt('pipelines.setup'),
    'pipelines.setSetup': () => notBuilt('pipelines.setSetup'),
    'pipelines.undoUpdate': () => notBuilt('pipelines.undoUpdate'),
    'imports.start': () => notBuilt('imports.start'),
    'imports.update': () => notBuilt('imports.update'),
    'imports.choose': () => notBuilt('imports.choose'),
    'imports.get': () => notBuilt('imports.get'),
    'imports.list': () => [],
    'imports.file': () => notBuilt('imports.file'),
    'imports.accept': () => notBuilt('imports.accept'),
    'imports.discard': () => notBuilt('imports.discard'),
    'activity.list': () => activity.list(),
  };
  handlers = all;
  const dispatch = createDispatcher(orchestratorApi, all);

  return { dispatch, closeAll };
}
