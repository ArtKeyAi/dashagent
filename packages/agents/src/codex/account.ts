import type { AgentAuth, ModelInfo, Tiers, UsageLimits, UsageWindow, UsageWindowKind } from '@dashagent/types';
import { effortRank, familyFromId } from '../routing/families';
import { familyPrice } from '../routing/prices';
import { tierStrengths } from '../routing/strength';
import type { AccountReply, CodexModel, RateLimitSnapshot } from './protocol';

/** Sign-in, plan windows, models and tiers, from `account/read`, `account/rateLimits/read` and `model/list`. */

export const SIGNED_IN_WITH_KEY: AgentAuth = { state: 'signedIn', method: 'api key', plan: null };

const METHODS: Record<string, string> = { chatgpt: 'chatgpt', apiKey: 'api key', amazonBedrock: 'amazon bedrock' };

/** The plan only: never the email or account id that `account/read` also returns. */
export function authFromAccount(reply: AccountReply): AgentAuth {
  const account = reply.account;
  if (!account) return { state: reply.requiresOpenaiAuth === false ? 'unknown' : 'signedOut', method: null, plan: null };
  return { state: 'signedIn', method: METHODS[account.type] ?? account.type, plan: account.planType ?? null };
}

function windowLabel(minutes: number | null | undefined): string {
  if (!minutes) return 'Usage';
  if (minutes % 1440 === 0) return minutes === 10080 ? 'Weekly' : `${minutes / 1440}-day`;
  if (minutes % 60 === 0) return `${minutes / 60}-hour`;
  return `${minutes}-minute`;
}

/** A window's kind by its length: 5 hours, a week, or anything else (the free plan's 30 days). */
function windowKind(minutes: number | null | undefined): UsageWindowKind {
  return minutes === 300 ? 'fiveHour' : minutes === 10080 ? 'weekly' : 'other';
}

/** Codex's plan windows (one 30-day window on the free plan; paid plans add a second). */
export function usageFromRateLimits(snapshot: RateLimitSnapshot, now: number): UsageLimits | null {
  const windows: UsageWindow[] = [];
  for (const [id, window] of [['primary', snapshot.primary], ['secondary', snapshot.secondary]] as const) {
    if (!window) continue;
    windows.push({
      id,
      label: windowLabel(window.windowDurationMins),
      usedPercent: Math.min(100, Math.max(0, window.usedPercent)),
      resetsAt: window.resetsAt ? window.resetsAt * 1000 : null,
      kind: windowKind(window.windowDurationMins),
    });
  }
  return windows.length ? { windows, checkedAt: now } : null;
}

/**
 * Before M6f, model ids carried the reasoning effort (`gpt-6-luna@low`), one entry per level. Such an id still runs as
 * that model at that level; a bare id has no level of its own (the session's `effort`, else Codex's default).
 */
export function parseModel(id: string): { model: string; effort: string | null } {
  const at = id.lastIndexOf('@');
  return at > 0 ? { model: id.slice(0, at), effort: id.slice(at + 1) } : { model: id, effort: null };
}

/**
 * The default model first, then the rest in Codex's order, each once with every reasoning effort Codex offers for it
 * (`efforts`, weakest first: low … xhigh, max, and ultra on some) and its own default (`defaultReasoningEffort`).
 * Strength follows the tier mapping (the strong pick 3, the standard 2, the fast 1; other families by price) and the
 * price is the family table's estimate. `billing`: `plan` on a ChatGPT sign-in, `key` on an API key; unknown otherwise
 * (counts as a key).
 */
export function toModelInfo(models: CodexModel[], billing?: 'plan' | 'key'): ModelInfo[] {
  const visible = models.filter((model) => !model.hidden);
  const ordered = [...visible.filter((model) => model.isDefault), ...visible.filter((model) => !model.isDefault)];
  const entries = ordered.map((model) => {
    const family = familyFromId(model.id);
    return { id: model.id, family, effort: null, price: familyPrice(family) };
  });
  const strengths = tierStrengths(entries, defaultTiers(ordered));
  return ordered.map((model, index) => {
    const efforts = (model.supportedReasoningEfforts ?? []).map((entry) => entry.reasoningEffort).sort((a, b) => effortRank(a) - effortRank(b));
    const defaultEffort = model.defaultReasoningEffort && efforts.includes(model.defaultReasoningEffort) ? model.defaultReasoningEffort : null;
    return {
      id: model.id,
      label: model.displayName ?? model.id,
      description: model.description ?? null,
      family: entries[index]!.family,
      strength: strengths[index],
      price: entries[index]!.price,
      free: false,
      ...(billing ? { billing } : {}),
      ...(efforts.length ? { efforts, defaultEffort } : {}),
    };
  });
}

/** The model to run when the caller didn't pick one: Codex's default. */
export function defaultModel(models: CodexModel[]): string | null {
  return (models.find((item) => item.isDefault && !item.hidden) ?? models.find((item) => !item.hidden))?.id ?? null;
}

/** Preferred models per tier, best first. The plan's own default model fills any gap. */
const STRONG = ['gpt-6-astra', 'gpt-6.1-sol', 'gpt-6-sol'];
const FAST = ['gpt-6-luna'];

export function defaultTiers(models: Array<Pick<ModelInfo, 'id'>>): Tiers | null {
  const first = models[0];
  if (!first) return null;
  const pick = (preferred: string[]) => preferred.find((id) => models.some((model) => model.id === id)) ?? first.id;
  return { strong: pick(STRONG), standard: first.id, fast: pick(FAST) };
}
