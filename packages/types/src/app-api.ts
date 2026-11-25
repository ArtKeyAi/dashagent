import { z } from 'zod';
import { orchestratorApi, orchestratorEvents, SystemInfo } from './orchestrator-api';
import type { Contract, EventContract, EventOf } from './rpc';

/** What the UI can ask the app. The UI reaches the orchestrator only through this API. */

export const OrchestratorState = z.enum(['starting', 'running', 'stopping', 'stopped', 'failed']);
export type OrchestratorState = z.infer<typeof OrchestratorState>;

export const OrchestratorStatus = z.object({
  state: OrchestratorState,
  /** Set while the orchestrator is running. */
  info: SystemInfo.nullable(),
  /** Why it last stopped or failed to start. */
  error: z.string().nullable(),
  /** When the state last changed, in epoch milliseconds. */
  since: z.number(),
});
export type OrchestratorStatus = z.infer<typeof OrchestratorStatus>;

const { 'system.shutdown': _shutdown, 'system.info': _info, ...forwarded } = orchestratorApi;

/** The orchestrator methods main forwards unchanged, checked against the same schema on both edges. */
export const forwardedApi = forwarded satisfies Contract;
export type ForwardedApi = typeof forwardedApi;

export const appApi = {
  'orchestrator.status': { params: z.object({}), result: OrchestratorStatus },
  'orchestrator.restart': { params: z.object({}), result: OrchestratorStatus },
  ...forwardedApi,
} satisfies Contract;
export type AppApi = typeof appApi;

export const appEvents = {
  'orchestrator.status': OrchestratorStatus,
  ...orchestratorEvents,
} satisfies EventContract;
export type AppEvent = EventOf<typeof appEvents>;
