import { z } from 'zod';
import { AgentId, ModelPick, Role, RouteInfo, UsageWindowKind } from './agents';
import { SuiteId } from './suites';
import type { Contract } from './rpc';

/**
 * Smart model choosing (M6b). Every piece of work is routed by its kind (`Role`), the model's strength, cost and the
 * agents' live plan usage. The user's picks pin what they cover: the orchestrator's or a subagent's, then the suite's,
 * then the global role's.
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

/**
 * What a pick of its own covers (M6d): one subagent wherever it runs, or the suite's orchestrator (every run's, including
 * a run with no subagents, which the orchestrator does alone). Step pins are gone.
 */
export const ModelTarget = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('agent'), agent: z.string().min(1).max(80) }),
  z.object({ kind: z.literal('orchestrator') }),
]);
export type ModelTarget = z.infer<typeof ModelTarget>;

/** Where the orchestrator or a subagent would run now, and the user's own pick for it, if any. */
export const ModelPreviewItem = z.object({
  target: ModelTarget,
  title: z.string(),
  /** Null when it can't be routed now. */
  route: RouteInfo.nullable(),
  pick: ModelPick.nullable(),
});
export type ModelPreviewItem = z.infer<typeof ModelPreviewItem>;

export const modelsApi = {
  'models.get': { params: z.object({}), result: ModelsState },
  /**
   * Sets (or clears, with null) your global pick for a role. M6f: `pick.effort` is one of the model's `efforts` (another
   * is refused in plain words), or absent for Automatic; an id saved with its level before M6f is kept as model and level.
   */
  'models.set': { params: z.object({ role: Role, pick: ModelPick.nullable() }), result: ModelsState },
  'models.setPaidFallback': { params: z.object({ on: z.boolean(), capUsd: z.number().min(0).max(10000) }), result: ModelsState },
  /** Answers an 80% nudge: Move (true) or Not now (false), until that window resets. */
  'models.move': { params: z.object({ agentId: AgentId, accept: z.boolean() }), result: ModelsState },
  /** Where a suite's orchestrator (first) and each subagent of its workflow would run now. */
  'models.preview': {
    params: z.object({ suiteId: SuiteId, workflow: z.string().min(1).max(40).optional() }),
    result: z.array(ModelPreviewItem),
  },
  /**
   * Pins (or unpins, with null) a suite's orchestrator or one of its subagents to a model, its level checked as
   * `models.set` checks it. Kept in app data.
   */
  'suites.setModelPin': {
    params: z.object({ suiteId: SuiteId, target: ModelTarget, pick: ModelPick.nullable() }),
    result: z.array(ModelPreviewItem),
  },
} satisfies Contract;
export type ModelsApi = typeof modelsApi;

/** Picks, moves, nudges or limits changed: read `models.get` again. */
export const ModelsChanged = z.object({});
export type ModelsChanged = z.infer<typeof ModelsChanged>;
