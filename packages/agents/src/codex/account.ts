import type { AgentAuth, ModelInfo, Tiers, UsageLimits, UsageWindow } from '@dashagent/types';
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
    });
  }
  return windows.length ? { windows, checkedAt: now } : null;
}

/**
 * Codex's reasoning effort is part of what a tier means, so model ids carry it: `gpt-6-luna@low`.
 * A bare id runs at `medium`, which every Codex model supports.
 */
const EFFORTS = ['low', 'medium', 'high'];
const DEFAULT_EFFORT = 'medium';

export function parseModel(id: string): { model: string; effort: string } {
  const at = id.lastIndexOf('@');
  return at > 0 ? { model: id.slice(0, at), effort: id.slice(at + 1) } : { model: id, effort: DEFAULT_EFFORT };
}

/** The default model first, then the rest in Codex's order; each at low, medium and high effort. */
export function toModelInfo(models: CodexModel[]): ModelInfo[] {
  const visible = models.filter((model) => !model.hidden);
  const ordered = [...visible.filter((model) => model.isDefault), ...visible.filter((model) => !model.isDefault)];
  return ordered.flatMap((model) => {
    const supported = model.supportedReasoningEfforts?.map((entry) => entry.reasoningEffort) ?? EFFORTS;
    return EFFORTS.filter((effort) => supported.includes(effort)).map((effort) => ({
      id: `${model.id}@${effort}`,
      label: `${model.displayName ?? model.id} (${effort})`,
      description: model.description ?? null,
    }));
  });
}

/** The model to run when the caller didn't pick one: Codex's default at its own default effort. */
export function defaultModel(models: CodexModel[]): string | null {
  const model = models.find((item) => item.isDefault && !item.hidden) ?? models.find((item) => !item.hidden);
  if (!model) return null;
  const effort = model.defaultReasoningEffort && EFFORTS.includes(model.defaultReasoningEffort) ? model.defaultReasoningEffort : DEFAULT_EFFORT;
  return `${model.id}@${effort}`;
}

/** Preferred models per tier, best first. The plan's own default model fills any gap. */
const STRONG = ['gpt-6-astra', 'gpt-6.1-sol', 'gpt-6-sol'];
const FAST = ['gpt-6-luna'];

export function defaultTiers(models: ModelInfo[]): Tiers | null {
  const first = models[0];
  if (!first) return null;
  const fallback = parseModel(first.id).model;
  const has = (id: string) => models.some((model) => model.id === id);
  const pick = (preferred: string[], effort: string) =>
    [...preferred, fallback].map((model) => `${model}@${effort}`).find(has) ?? first.id;
  return { strong: pick(STRONG, 'high'), standard: pick([], 'medium'), fast: pick(FAST, 'low') };
}
