import type { EventOf, MethodName, OrchestratorApi, OrchestratorEvents, Params, Result } from '@dashagent/types';
import type { Activity } from './activity';
import type { Registry } from './agents/registry';
import type { Emit } from './handlers';
import type { Keychain } from './keychain';
import type { SettingsStore } from './settings';

/** What the M3 services (pipelines and runs, chats) get from the orchestrator. */
export interface ServiceContext {
  dataDir: string;
  /** Where pipeline folders live (`~/Dashagent`, or `DASHAGENT_PIPELINES_DIR`). */
  pipelinesDir: string;
  settings: SettingsStore;
  keychain: Keychain;
  /** Sends an event to the app. Services inside the orchestrator see it too, through `on`. */
  emit: Emit;
  on(listener: (event: EventOf<OrchestratorEvents>) => void): () => void;
  registry: Registry;
  activity: Activity;
  /** Calls any orchestrator method by name, with its params checked like a request from the app (the chat's tools use it). */
  call<M extends MethodName<OrchestratorApi>>(method: M, params: Params<OrchestratorApi, M>): Promise<Result<OrchestratorApi, M>>;
}
