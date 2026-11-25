import { z } from 'zod';
import { SystemInfo } from './orchestrator-api';
import type { Contract } from './rpc';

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

export const appApi = {
  'orchestrator.status': { params: z.object({}), result: OrchestratorStatus },
  'orchestrator.restart': { params: z.object({}), result: OrchestratorStatus },
} satisfies Contract;
export type AppApi = typeof appApi;

export const AppEvent = z.discriminatedUnion('name', [
  z.object({ name: z.literal('orchestrator.status'), payload: OrchestratorStatus }),
]);
export type AppEvent = z.infer<typeof AppEvent>;
