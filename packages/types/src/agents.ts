import { z } from 'zod';

/** Everything the app knows about agents, shared by the orchestrator, the UI and (in M3) the chat. */

export const AgentId = z.enum(['claude', 'codex', 'opencode', 'antigravity']);
export type AgentId = z.infer<typeof AgentId>;

/** The three pipeline modes from build-plan 2.2. Each adapter maps them onto its agent's own settings. */
export const PermissionMode = z.enum(['manual', 'acceptEdits', 'auto']);
export type PermissionMode = z.infer<typeof PermissionMode>;

export const Tier = z.enum(['strong', 'standard', 'fast']);
export type Tier = z.infer<typeof Tier>;

export const Tiers = z.object({ strong: z.string(), standard: z.string(), fast: z.string() });
export type Tiers = z.infer<typeof Tiers>;

export const ModelInfo = z.object({
  id: z.string(),
  label: z.string(),
  description: z.string().nullable(),
});
export type ModelInfo = z.infer<typeof ModelInfo>;

/** One plan window, such as Claude's five-hour or weekly limit. */
export const UsageWindow = z.object({
  id: z.string(),
  label: z.string(),
  usedPercent: z.number().min(0).max(100),
  /** Epoch milliseconds, when the agent reports it. */
  resetsAt: z.number().nullable(),
});
export type UsageWindow = z.infer<typeof UsageWindow>;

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
  checkedAt: z.number(),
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
