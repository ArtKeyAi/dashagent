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
import { createDashboardService } from './dashboards';
import { HOST_ORIGIN, type CallOrigin, type ServiceContext } from './context';
import type { Emit, OrchestratorHandlers } from './handlers';
import { createImportService, type ImportServiceOptions } from './imports';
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
  /** Tests: local repos for GitHub, a fake registry, a shorter import timeout. */
  importOptions?: Pick<ImportServiceOptions, 'fetch' | 'timeoutMs'>;
}

/** The four agents, in build order (build-plan 2.3). */
/** M5b methods whose services land in a later task: they answer with a clear error until then. */
function notBuiltYet<M extends keyof OrchestratorHandlers>(methods: M[]): Pick<OrchestratorHandlers, M> {
  return Object.fromEntries(
    methods.map((method) => [method, () => Promise.reject(new Error(`${method} isn't available yet.`))]),
  ) as unknown as Pick<OrchestratorHandlers, M>;
}

export const realAdapters =(context: (agentId: AgentId) => AdapterContext): AgentAdapter[] => [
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
  importOptions = {},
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
    async call(method, params, origin = HOST_ORIGIN) {
      if (!handlers) throw new Error('The orchestrator is still starting.');
      const parsed = orchestratorApi[method].params.parse(params);
      const handler = handlers[method] as (params: unknown, origin: CallOrigin) => unknown;
      return orchestratorApi[method].result.parse(await handler(parsed, origin)) as never;
    },
  };
  const { closeAll: closePipelines, internals, ...pipelineHandlers } = createPipelineService(context);
  const imports = createImportService({ context, pipelines: internals, ...importOptions });
  const { closeAll: closeChats, ...chatHandlers } = createChatService(context);
  const { closeAll: closeDashboards, ...dashboardHandlers } = createDashboardService(context, { runs: { decide: internals.decide } });
  const closeAll = async () => {
    await Promise.all([closeChats(), closeDashboards(), imports.closeAll(), closePipelines(), closeAgents()]);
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
    ...imports.handlers,
    ...dashboardHandlers,
    ...notBuiltYet(['records.collections', 'records.list', 'records.get', 'records.upsert', 'records.delete', 'records.history', 'records.problems', 'pipelines.safety', 'pipelines.confirmSafety']),
    'activity.list': () => activity.list(),
  };
  handlers = all;
  const dispatch = createDispatcher(orchestratorApi, all);

  return { dispatch, closeAll };
}
