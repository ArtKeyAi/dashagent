import { z } from 'zod';
import type { AgentAuth, ModelInfo, Tiers, UsageLimits, UsageWindow, UsageWindowKind } from '@dashagent/types';
import { familyFromId } from '../routing/families';
import { familyPrice } from '../routing/prices';
import { tierStrengths } from '../routing/strength';
import { RateLimitWindow } from './protocol';

/** Sign-in, models and plan usage, read from `claude auth status` and the free control requests. */

const AuthStatus = z.object({
  loggedIn: z.boolean().optional(),
  authMethod: z.string().optional(),
  subscriptionType: z.string().nullish(),
});

/** `claude auth status` prints JSON and exits 1 when signed out. Email and org fields are never read. */
export function parseAuthStatus(stdout: string, code: number | null): AgentAuth {
  let parsed: z.infer<typeof AuthStatus> | null = null;
  try {
    const result = AuthStatus.safeParse(JSON.parse(stdout));
    if (result.success) parsed = result.data;
  } catch {
    // Not JSON: fall back to the exit code.
  }
  const loggedIn = parsed?.loggedIn ?? (code === 1 ? false : null);
  if (loggedIn === null) return { state: 'unknown', method: null, plan: null };
  if (!loggedIn) return { state: 'signedOut', method: null, plan: null };
  const method = parsed?.authMethod && parsed.authMethod !== 'none' ? parsed.authMethod : null;
  return { state: 'signedIn', method, plan: parsed?.subscriptionType ?? null };
}

/** One entry of the `initialize` reply's `models` list. */
export const InitModel = z.object({
  value: z.string(),
  resolvedModel: z.string().optional(),
  displayName: z.string().optional(),
  description: z.string().optional(),
  supportsAutoMode: z.boolean().optional(),
  /** M6f: the model takes `--effort`, at these levels (2.1.332: low, medium, high, xhigh, max; Opus 4.6 has no xhigh). */
  supportsEffort: z.boolean().optional(),
  supportedEffortLevels: z.array(z.string()).optional(),
});
export type InitModel = z.infer<typeof InitModel>;

/** The models from an `initialize` reply. Entries that don't parse are skipped. */
export function initModels(response: Record<string, unknown> | undefined): InitModel[] {
  const list = Array.isArray(response?.['models']) ? (response['models'] as unknown[]) : [];
  return list.flatMap((item) => {
    const parsed = InitModel.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

/** How Claude Code's calls are paid for: a claude.ai subscription is a plan; anything else is unknown (counts as a key). */
export function claudeBilling(auth: AgentAuth): 'plan' | undefined {
  return auth.state === 'signedIn' && (auth.plan || auth.method === 'claude.ai') ? 'plan' : undefined;
}

/** `claude-opus`, `claude-sonnet`… from the model the alias resolves to, in the catalogs' family words. */
function familyOf(model: InitModel): string {
  const family = familyFromId(model.resolvedModel ?? model.value);
  return family.startsWith('claude') ? family : `claude-${family}`;
}

/**
 * `default` is an alias of another listed model, so it isn't offered on its own. Strength comes from the tier mapping
 * (opus 3, sonnet 2, haiku 1; other families by their estimated price), and the price is the family table's estimate:
 * on a plan, calls cost quota, not money. M6f: `efforts` are the levels `--effort` takes for the model; `initialize`
 * names no default level, so `defaultEffort` stays unset (Claude Code's own default runs without `--effort`).
 */
export function toModelInfo(models: InitModel[], billing?: 'plan'): ModelInfo[] {
  const listed = models.filter((model) => model.value !== 'default');
  const entries = listed.map((model) => {
    const family = familyOf(model);
    return { id: model.value, family, effort: null, price: familyPrice(family) };
  });
  const strengths = tierStrengths(entries, defaultTiers(entries));
  return listed.map((model, index) => {
    const entry = entries[index]!;
    return {
      id: model.value,
      label: model.displayName ?? model.value,
      description: model.description ?? null,
      family: entry.family,
      strength: strengths[index],
      price: entry.price,
      free: false,
      ...(billing ? { billing } : {}),
      ...(model.supportsEffort && model.supportedEffortLevels?.length ? { efforts: model.supportedEffortLevels } : {}),
    };
  });
}

const TIERS: Tiers = { strong: 'opus', standard: 'sonnet', fast: 'haiku' };

export function defaultTiers(models: Array<Pick<ModelInfo, 'id'>>): Tiers | null {
  const ids = new Set(models.map((model) => model.id));
  return Object.values(TIERS).every((id) => ids.has(id)) ? { ...TIERS } : null;
}

const WINDOWS: Record<string, string> = { five_hour: '5-hour limit', seven_day: 'Weekly limit' };
const KINDS: Record<string, UsageWindowKind> = { five_hour: 'fiveHour', seven_day: 'weekly' };

function window(id: string, usedPercent: number | undefined, resetsAt: number | null): UsageWindow | null {
  if (usedPercent === undefined || !Number.isFinite(usedPercent)) return null;
  return {
    id,
    label: WINDOWS[id] ?? id,
    usedPercent: Math.min(100, Math.max(0, Math.round(usedPercent * 100) / 100)),
    resetsAt,
    kind: KINDS[id] ?? 'other',
  };
}

const GetUsageWindow = z.object({ utilization: z.number().nullish(), resets_at: z.string().nullish() });
const GetUsage = z.object({
  rate_limits_available: z.boolean().optional(),
  rate_limits: z.object({ five_hour: GetUsageWindow.nullish(), seven_day: GetUsageWindow.nullish() }).optional(),
});

/**
 * Plan windows from a `get_usage` reply. Utilization is a percent (0–100) and resets are ISO times there.
 * Everything else in the reply (spend, and the private `behaviors` block) is ignored.
 */
export function usageFromGetUsage(response: Record<string, unknown> | undefined, now: number): UsageLimits | null {
  const parsed = GetUsage.safeParse(response ?? {});
  if (!parsed.success || parsed.data.rate_limits_available === false || !parsed.data.rate_limits) return null;
  const windows = Object.keys(WINDOWS).flatMap((id) => {
    const raw = parsed.data.rate_limits?.[id as 'five_hour' | 'seven_day'];
    const resetsAt = raw?.resets_at ? Date.parse(raw.resets_at) : NaN;
    const item = window(id, raw?.utilization ?? undefined, Number.isNaN(resetsAt) ? null : resetsAt);
    return item ? [item] : [];
  });
  return windows.length ? { windows, checkedAt: now } : null;
}

/**
 * Plan windows from a `rate_limit_event`. Utilization is a fraction (0–1) and resets are epoch seconds there. A window
 * the server calls `rejected` is used up, whatever its rounded utilization says (M6 spike §3).
 */
export function usageFromRateLimit(windows: Record<string, z.infer<typeof RateLimitWindow>> | undefined, now: number): UsageLimits | null {
  const list = Object.keys(WINDOWS).flatMap((id) => {
    const raw = windows?.[id];
    const used = raw?.status === 'rejected' ? 1 : raw?.utilization;
    const item = window(id, used === undefined ? undefined : used * 100, raw?.resetsAt ? raw.resetsAt * 1000 : null);
    return item ? [item] : [];
  });
  return list.length ? { windows: list, checkedAt: now } : null;
}
