import { z } from 'zod';
import type { Contract } from './rpc';

/** What the app (Electron main) can ask the orchestrator. */

export const SystemInfo = z.object({
  version: z.string(),
  pid: z.number().int().positive(),
  nodeVersion: z.string(),
  platform: z.string(),
  arch: z.string(),
  uptimeMs: z.number().nonnegative(),
});
export type SystemInfo = z.infer<typeof SystemInfo>;

export const orchestratorApi = {
  'system.info': { params: z.object({}), result: SystemInfo },
  'system.shutdown': { params: z.object({}), result: z.object({}) },
} satisfies Contract;
export type OrchestratorApi = typeof orchestratorApi;
