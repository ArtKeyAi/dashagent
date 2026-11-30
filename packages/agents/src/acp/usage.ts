import { z } from 'zod';
import type { AgentAuth, ModelInfo, UsageLimits, UsageWindow, UsageWindowKind } from '@dashagent/types';
import type { CommandResult } from '../process';

/** Sign-in and plan windows from `agy -p /usage --output-format json`, which answers without a model turn. */

const Bucket = z.object({
  id: z.string(),
  name: z.string().nullish(),
  window: z.string().nullish(),
  remaining_fraction: z.number(),
  reset_time: z.string().nullish(),
});
const Group = z.object({ name: z.string(), description: z.string().nullish(), buckets: z.array(z.unknown()) });
const Reply = z.object({
  status: z.string().nullish(),
  num_turns: z.number(),
  command: z.object({ name: z.string(), data: z.object({ groups: z.array(z.unknown()) }) }).nullish(),
});

/** Only these strings mean signed out; anything else unreadable stays `unknown`. */
const SIGNED_OUT = [/not logged in/i, /not signed in/i, /authentication required/i, /not logged into antigravity/i];

export interface UsageCheck {
  auth: AgentAuth;
  usage: UsageLimits | null;
  /** Set when the check did something other than read usage, such as running a model turn. */
  problem: string | null;
}

const WINDOW_LABELS: Record<string, string> = { '5h': '5-hour limit', weekly: 'Weekly limit' };
const WINDOW_KINDS: Record<string, UsageWindowKind> = { '5h': 'fiveHour', weekly: 'weekly' };

/**
 * The ids of the models a group's windows limit. agy names them in the group's description ("Models within this group:
 * Gemini 4 Neon, …, Gemini 3.8 Flash"): a model's label is that name ("Gemini 4 Neon"), or adds a note ("GPT-OSS 120B
 * (Medium)"; before M6f, the thinking level). Undefined without the model list or the names: the window then limits
 * the whole agent.
 */
export function groupModels(description: string | null | undefined, models: ModelInfo[]): string[] | undefined {
  const listed = /models within this group:\s*(.+)$/i.exec(description ?? '')?.[1];
  if (!listed || !models.length) return undefined;
  const names = listed.split(',').map((name) => name.trim().replace(/\.$/, '')).filter(Boolean);
  const ids = models.filter((model) => names.some((name) => model.label === name || model.label.startsWith(`${name} (`))).map((model) => model.id);
  return ids.length ? ids : undefined;
}

function toWindow(group: string, raw: unknown, models: string[] | undefined): UsageWindow | null {
  const bucket = Bucket.safeParse(raw);
  if (!bucket.success) return null;
  const { id, name, window, remaining_fraction: remaining, reset_time: reset } = bucket.data;
  const resetsAt = reset ? Date.parse(reset) : NaN;
  return {
    id,
    label: `${group}: ${WINDOW_LABELS[window ?? ''] ?? name ?? id}`,
    usedPercent: Math.min(100, Math.max(0, Math.round((1 - remaining) * 10_000) / 100)),
    // agy reports an unused window with a reset at the epoch.
    resetsAt: Number.isNaN(resetsAt) || resetsAt <= 0 ? null : resetsAt,
    kind: WINDOW_KINDS[window ?? ''] ?? 'other',
    ...(models ? { models } : {}),
  };
}

/** `models`: the agent's model list (from the last check), so each group's windows name the models they limit. */
export function parseUsage(result: Pick<CommandResult, 'code' | 'stdout' | 'stderr'>, now: number, models: ModelInfo[] = []): UsageCheck {
  const unknown: AgentAuth = { state: 'unknown', method: null, plan: null };
  let json: unknown;
  try {
    json = JSON.parse(result.stdout);
  } catch {
    const output = `${result.stdout}\n${result.stderr}`;
    if (SIGNED_OUT.some((pattern) => pattern.test(output))) return { auth: { state: 'signedOut', method: null, plan: null }, usage: null, problem: null };
    return { auth: unknown, usage: null, problem: null };
  }
  const reply = Reply.safeParse(json);
  if (!reply.success) return { auth: unknown, usage: null, problem: null };
  if (reply.data.num_turns !== 0) {
    return { auth: unknown, usage: null, problem: 'The usage check ran a model turn instead of reading usage, so nothing was counted.' };
  }
  if (reply.data.command?.name !== 'usage') return { auth: unknown, usage: null, problem: null };
  const windows = reply.data.command.data.groups.flatMap((raw) => {
    const group = Group.safeParse(raw);
    if (!group.success) return [];
    const limits = groupModels(group.data.description, models);
    return group.data.buckets.flatMap((bucket) => toWindow(group.data.name, bucket, limits) ?? []);
  });
  return {
    auth: { state: 'signedIn', method: null, plan: null },
    usage: windows.length ? { windows, checkedAt: now } : null,
    problem: null,
  };
}
