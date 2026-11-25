import type { EventOf, Handlers, OrchestratorApi, OrchestratorEvents } from '@dashagent/types';

/** Handler groups: each area of the orchestrator answers its own slice of the API. */
export type OrchestratorHandlers = Handlers<OrchestratorApi>;
export type HandlerGroup<K extends keyof OrchestratorApi> = Pick<OrchestratorHandlers, K>;

/** Sends an event to the app. */
export type Emit = (event: EventOf<OrchestratorEvents>) => void;

/** Thrown by handlers whose task hasn't landed yet, so the API stays complete while M2 is built. */
export function notBuilt(method: string): never {
  throw new Error(`${method} isn't built yet.`);
}
