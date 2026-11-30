import { z } from 'zod';

/** Everything the app knows about agents, shared by the orchestrator, the UI and (in M3) the chat. */

export const AgentId = z.enum(['claude', 'codex', 'opencode', 'antigravity']);
export type AgentId = z.infer<typeof AgentId>;

/** The three suite modes from build-plan 2.2. Each adapter maps them onto its agent's own settings. */
export const PermissionMode = z.enum(['manual', 'acceptEdits', 'auto']);
export type PermissionMode = z.infer<typeof PermissionMode>;

export const Tier = z.enum(['strong', 'standard', 'fast']);
export type Tier = z.infer<typeof Tier>;

export const Tiers = z.object({ strong: z.string(), standard: z.string(), fast: z.string() });
export type Tiers = z.infer<typeof Tiers>;

/** A model's price in US dollars per million tokens, from the provider's catalog or the app's table by family. */
export const ModelPrice = z.object({ inputPerM: z.number().nonnegative(), outputPerM: z.number().nonnegative() });
export type ModelPrice = z.infer<typeof ModelPrice>;

export const ModelInfo = z.object({
  id: z.string(),
  label: z.string(),
  description: z.string().nullable(),
  /** M6b: the model family ("sonnet", "gpt", "gemini", "glm"…), from the catalog or the id. Absent: unknown. */
  family: z.string().nullable().optional(),
  /** M6b: 1 (fast and cheap) to 3 (the strongest the agent offers), for routing. Absent: unknown. */
  strength: z.number().int().min(1).max(3).optional(),
  /** M6b: per-token price, when known. On a plan it's notional (calls cost quota, not money): see `billing`. */
  price: ModelPrice.nullable().optional(),
  /** M6b: true for a model the provider offers at no cost. */
  free: z.boolean().optional(),
  /**
   * M6b: how a call is paid for. `plan`: a sign-in's quota (Claude Code, Codex and Antigravity sign-ins, GitHub Copilot,
   * OpenCode Go); `key`: pay-per-token (OpenRouter, Z.ai, an OpenAI key), used only when paid fallback is on;
   * `free`: no cost. Absent: unknown, treated as `key`.
   */
  billing: z.enum(['plan', 'key', 'free']).optional(),
  /** M6b: the context window in tokens, when the catalog says. */
  contextTokens: z.number().int().positive().nullable().optional(),
});
export type ModelInfo = z.infer<typeof ModelInfo>;

/** M6b: which plan window a reading is, so routing treats every agent's windows alike. */
export const UsageWindowKind = z.enum(['fiveHour', 'weekly', 'other']);
export type UsageWindowKind = z.infer<typeof UsageWindowKind>;

/** One plan window, such as Claude's five-hour or weekly limit. */
export const UsageWindow = z.object({
  id: z.string(),
  label: z.string(),
  usedPercent: z.number().min(0).max(100),
  /** Epoch milliseconds, when the agent reports it. */
  resetsAt: z.number().nullable(),
  /** M6b. Absent in older readings: treated as `other`. */
  kind: UsageWindowKind.optional(),
  /**
   * M6b: the model ids this window limits, when it covers only some (Antigravity's per-group windows). Absent: the
   * whole agent.
   */
  models: z.array(z.string()).optional(),
});
export type UsageWindow = z.infer<typeof UsageWindow>;

/**
 * M6b: the kind of work, for smart model choosing.
 * - `code`: UI and React code (Create, dashboard edits, suggestions);
 * - `writing`: deep writing and judgment (imports, consolidation, writing and reviewing steps);
 * - `extraction`: extraction and classification (rule jobs, steps that extract, classify, tag or score);
 * - `summary`: quick summaries;
 * - `general`: everything else (chats, orchestrators, coordinators).
 */
export const Role = z.enum(['code', 'writing', 'extraction', 'summary', 'general']);
export type Role = z.infer<typeof Role>;

/** M6b: an agent and one of its models, as the user picked them. A pick pins the work it covers. */
export const ModelPick = z.object({ agentId: AgentId, model: z.string().min(1).max(200) });
export type ModelPick = z.infer<typeof ModelPick>;

/** M6b: where a piece of work runs, and why, in words the run details show. */
export const RouteInfo = z.object({
  agentId: AgentId,
  /** The model id passed to the agent; null when the agent's own default runs. */
  model: z.string().nullable(),
  /** The model's name as the UI shows it ("Sonnet", "GPT-6 Sol"), never a tier word. */
  modelLabel: z.string(),
  role: Role,
  /** One line: "your default agent", "your pick for UI code", "moved from Claude Code (weekly 96%)". */
  reason: z.string(),
  /** Set when the work left the agent it would have run on. */
  movedFrom: AgentId.nullable(),
  /** True when a pick of the user's fixed it, so nothing moves it. */
  pinned: z.boolean(),
});
export type RouteInfo = z.infer<typeof RouteInfo>;

export const UsageLimits = z.object({
  windows: z.array(UsageWindow),
  checkedAt: z.number(),
});
export type UsageLimits = z.infer<typeof UsageLimits>;

export const AuthState = z.enum(['signedIn', 'signedOut', 'unknown']);
export type AuthState = z.infer<typeof AuthState>;

export const AgentAuth = z.object({
  state: AuthState,
  /** How the agent is signed in, in the agent's own words (for example "claude.ai" or "chatgpt"). */
  method: z.string().nullable(),
  /** The plan, when the agent reports one (for example "max" or "free"). Never an email or account id. */
  plan: z.string().nullable(),
});
export type AgentAuth = z.infer<typeof AgentAuth>;

/** Where the app's OpenCode comes from: the user's own install, or the app's pinned private copy. */
export const AgentSource = z.enum(['user', 'private']);
export type AgentSource = z.infer<typeof AgentSource>;

export const AgentInfo = z.object({
  id: AgentId,
  name: z.string(),
  installed: z.boolean(),
  version: z.string().nullable(),
  path: z.string().nullable(),
  source: AgentSource.nullable(),
  auth: AgentAuth,
  /** Connected model providers, for agents that have them (OpenCode). Names only. */
  providers: z.array(z.string()),
  /** Providers the user linked to a stored key in the app (the private OpenCode, or Codex on an API key). */
  connections: z.array(z.object({ provider: z.string(), keyName: z.string() })),
  usage: UsageLimits.nullable(),
  models: z.array(ModelInfo),
  tiers: Tiers.nullable(),
  isDefault: z.boolean(),
  /** Why the last check failed, if it did. */
  error: z.string().nullable(),
  /** When the last check ended; 0 before the first one. */
  checkedAt: z.number(),
  /** When the check going now started; null when none is. The rest is the last check's (nothing before the first). */
  checkingSince: z.number().nullable(),
});
export type AgentInfo = z.infer<typeof AgentInfo>;

export const ToolKind = z.enum(['read', 'edit', 'execute', 'fetch', 'search', 'question', 'other']);
export type ToolKind = z.infer<typeof ToolKind>;

export const QuestionOption = z.object({ label: z.string(), description: z.string().nullable() });
export type QuestionOption = z.infer<typeof QuestionOption>;

export const Question = z.object({
  question: z.string(),
  header: z.string().nullable(),
  options: z.array(QuestionOption),
  multiSelect: z.boolean(),
});
export type Question = z.infer<typeof Question>;

/** Which subagent an event came from, when the agent says (for example Claude Code's task id). */
const subagent = z.string().optional();

/** What an agent session reports while it runs. Every adapter emits only these. */
export const AgentEvent = z.discriminatedUnion('type', [
  /** The agent's own session id, for resume. */
  z.object({ type: z.literal('started'), sessionId: z.string().nullable(), model: z.string().nullable() }),
  z.object({ type: z.literal('text'), delta: z.string() }),
  z.object({ type: z.literal('thinking'), delta: z.string() }),
  z.object({
    type: z.literal('tool'),
    id: z.string(),
    name: z.string(),
    kind: ToolKind,
    title: z.string(),
    status: z.enum(['running', 'done', 'failed', 'declined']),
    subagent,
  }),
  z.object({
    type: z.literal('permission'),
    requestId: z.string(),
    toolName: z.string(),
    kind: ToolKind,
    title: z.string(),
    /** The command, or a short description of the change. */
    detail: z.string().nullable(),
    paths: z.array(z.string()),
    subagent,
  }),
  z.object({ type: z.literal('question'), requestId: z.string(), questions: z.array(Question), subagent }),
  /** The agent withdrew a request before it was answered, for example after an interrupt. */
  z.object({ type: z.literal('requestCancelled'), requestId: z.string() }),
  z.object({
    type: z.literal('usage'),
    inputTokens: z.number().nullable(),
    outputTokens: z.number().nullable(),
    costUsd: z.number().nullable(),
  }),
  z.object({ type: z.literal('limits'), usage: UsageLimits }),
  z.object({
    type: z.literal('turnEnd'),
    status: z.enum(['completed', 'interrupted', 'failed']),
    error: z.string().nullable(),
  }),
  z.object({ type: z.literal('error'), message: z.string() }),
  /** The agent process ended. Nothing follows this event. */
  z.object({ type: z.literal('exit'), code: z.number().nullable() }),
]);
export type AgentEvent = z.infer<typeof AgentEvent>;

/** The user's answer to a permission or question event. */
export const RequestAnswer = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('permission'),
    decision: z.enum(['allow', 'deny']),
    /** Passed to the agent with a deny, so it can continue with that guidance. */
    message: z.string().optional(),
  }),
  z.object({
    type: z.literal('question'),
    /** Question text to the chosen label (several labels joined with ", " for multi-select). */
    answers: z.record(z.string(), z.string()),
  }),
]);
export type RequestAnswer = z.infer<typeof RequestAnswer>;

export const DownloadProgress = z.object({
  agentId: AgentId,
  state: z.enum(['downloading', 'verifying', 'done', 'failed']),
  receivedBytes: z.number(),
  totalBytes: z.number().nullable(),
  error: z.string().nullable(),
});
export type DownloadProgress = z.infer<typeof DownloadProgress>;
