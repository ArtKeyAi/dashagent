import { z } from 'zod';
import { AgentId, ModelPick, Role, RouteInfo, UsageWindowKind } from './agents';
import { PipelineId } from './pipelines';
import type { Contract } from './rpc';

/**
 * Smart model choosing (M6b). Every piece of work is routed by its kind (`Role`), the model's strength, cost and the
 * agents' live plan usage. The user's picks pin what they cover: a step's, then the pipeline's, then the global role's.
 */

export const RoleModels = z.object({
  role: Role,
  /** What "Automatic" picks now on the default agent, and why. Null when no agent is signed in. */
  auto: RouteInfo.nullable(),
  /** Your global pick for this role, or null for Automatic. */
  pick: ModelPick.nullable(),
});
export type RoleModels = z.infer<typeof RoleModels>;

/** Pay-per-token providers (OpenRouter, Z.ai, an OpenAI key…) as a fallback: off until you switch it on, with a cap. */
export const PaidFallback = z.object({
  on: z.boolean(),
  capUsd: z.number().min(0).max(10000),
  /** Spent on pay-per-token providers this calendar month. */
  spentUsd: z.number().min(0),
  /** `YYYY-MM`. */
  month: z.string(),
});
export type PaidFallback = z.infer<typeof PaidFallback>;

/** At 80% of a plan window: the suggestion to move movable work elsewhere until the window resets. */
export const RouteNudge = z.object({
  /** Stable while it waits: `<agentId>:<window>:<resetsAt>`. */
  id: z.string(),
  agentId: AgentId,
  window: UsageWindowKind,
  /** The window in words ("weekly window"). */
  windowLabel: z.string(),
  usedPercent: z.number().min(0).max(100),
  resetsAt: z.number().nullable(),
  /** Where movable work would go; null when no other agent fits. */
  to: AgentId.nullable(),
  since: z.number(),
});
export type RouteNudge = z.infer<typeof RouteNudge>;

/** A Move you accepted: movable work leaves `from` for `to` until the window resets. */
export const RouteMove = z.object({
  from: AgentId,
  to: AgentId,
  until: z.number().nullable(),
  acceptedAt: z.number(),
});
export type RouteMove = z.infer<typeof RouteMove>;

/** An agent that can't take work now (a window at 100%, or a usage-limit error), until its reset. */
export const LimitedAgent = z.object({ agentId: AgentId, until: z.number().nullable(), reason: z.string() });
export type LimitedAgent = z.infer<typeof LimitedAgent>;

export const ModelsState = z.object({
  roles: z.array(RoleModels),
  paidFallback: PaidFallback,
  nudges: z.array(RouteNudge),
  moves: z.array(RouteMove),
  limited: z.array(LimitedAgent),
});
export type ModelsState = z.infer<typeof ModelsState>;

/** One step of a workflow, or one subagent wherever it runs, for a pick of its own. */
export const ModelTarget = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('step'), workflow: z.string().min(1).max(40), step: z.string().min(1).max(80) }),
  z.object({ kind: z.literal('agent'), agent: z.string().min(1).max(80) }),
]);
export type ModelTarget = z.infer<typeof ModelTarget>;

/** Where a step or subagent would run now, and the user's own pick for it, if any. */
export const ModelPreviewItem = z.object({
  target: ModelTarget,
  title: z.string(),
  /** Null for a script step. */
  route: RouteInfo.nullable(),
  pick: ModelPick.nullable(),
});
export type ModelPreviewItem = z.infer<typeof ModelPreviewItem>;

export const modelsApi = {
  'models.get': { params: z.object({}), result: ModelsState },
  /** Sets (or clears, with null) your global pick for a role. */
  'models.set': { params: z.object({ role: Role, pick: ModelPick.nullable() }), result: ModelsState },
  'models.setPaidFallback': { params: z.object({ on: z.boolean(), capUsd: z.number().min(0).max(10000) }), result: ModelsState },
  /** Answers an 80% nudge: Move (true) or Not now (false), until that window resets. */
  'models.move': { params: z.object({ agentId: AgentId, accept: z.boolean() }), result: ModelsState },
  /** Where each step (and subagent) of a pipeline's workflows would run now. */
  'models.preview': {
    params: z.object({ pipelineId: PipelineId, workflow: z.string().min(1).max(40).optional() }),
    result: z.array(ModelPreviewItem),
  },
  /** Pins (or unpins, with null) one step or subagent of a pipeline to a model. Kept in app data. */
  'pipelines.setModelPin': {
    params: z.object({ pipelineId: PipelineId, target: ModelTarget, pick: ModelPick.nullable() }),
    result: z.array(ModelPreviewItem),
  },
} satisfies Contract;
export type ModelsApi = typeof modelsApi;

/** Picks, moves, nudges or limits changed: read `models.get` again. */
export const ModelsChanged = z.object({});
export type ModelsChanged = z.infer<typeof ModelsChanged>;
