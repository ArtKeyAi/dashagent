import { Role, type ModelInfo, type Tiers } from '@dashagent/types';
import { effortRank, familyFromId, nameKey, splitEffort, versionOf } from './families';
import { modelPriceScore } from './prices';
import { ROLE_TARGET } from './roles';
import { clampStrength, type Strength } from './strength';

/** A model's strength; unknown counts as the middle. */
export const strengthOf = (model: ModelInfo): Strength => clampStrength(model.strength ?? 2);

/** How a model is paid for; unknown counts as a pay-per-token key (the contract's rule). */
export const billingOf = (model: ModelInfo): 'plan' | 'key' | 'free' => model.billing ?? 'key';

/**
 * Whether automatic picks may use a model; a pin reaches any:
 * - a model providers' model (`provider`) with no price runs automatically only when the user gave it a strength
 *   (`auto`, a local or custom provider's model); its billing still counts (`key` only as paid fallback allows);
 * - any other pay-per-token model with no known price (OpenRouter's routers) can't be held under a cap or estimated.
 */
export function automatic(model: ModelInfo): boolean {
  if (model.auto) return true;
  if (model.provider && !model.price) return false;
  return billingOf(model) !== 'key' || Number.isFinite(modelPriceScore(model));
}

/**
 * The listed model an id names, and its level: an id saved before M6f, when Codex and Antigravity listed one entry per
 * thinking level (`gpt-6-luna@low`, `gemini-4-neon-high`), finds the model and the level (if the model still offers
 * it). An id listed as is has no level. Null when the agent doesn't list it.
 */
export function resolveModel(models: ModelInfo[], id: string): { model: ModelInfo; effort: string | null } | null {
  const exact = models.find((model) => model.id === id);
  if (exact) return { model: exact, effort: null };
  const { base, effort } = splitEffort(id);
  const model = effort ? models.find((item) => item.id === base) : undefined;
  return model ? { model, effort: effort && model.efforts?.includes(effort) ? effort : null } : null;
}

/** The level Automatic aims for at each strength: what Codex's and Antigravity's tiers ran at before M6f. */
const AUTO_EFFORT: Record<Strength, string> = { 1: 'low', 2: 'medium', 3: 'high' };

/**
 * Automatic thinking (M6f), by the work's target strength. Fast work runs at low (else the model's default). Standard
 * and strong work never think less than the model would by default: standard aims for medium, strong for high, and the
 * stronger of that and the model's default wins. A model that doesn't say its default keeps the agent's own for
 * standard work (no flag: a level the user set in Claude Code still holds) and asks for high on strong work. Null when
 * the model has no levels, or the aim isn't one of them and there's no default.
 */
export function autoEffort(model: ModelInfo | null | undefined, target: Strength): string | null {
  const efforts = model?.efforts ?? [];
  const aim = AUTO_EFFORT[target];
  const fallback = model?.defaultEffort && efforts.includes(model.defaultEffort) ? model.defaultEffort : null;
  if (!efforts.includes(aim)) return fallback;
  if (target === 1) return aim;
  if (!fallback) return target === 3 ? aim : null;
  return efforts.indexOf(aim) > efforts.indexOf(fallback) ? aim : fallback;
}

/** The level work runs at: the user's, when the model offers it (or isn't listed to tell), else Automatic's. */
export function effortFor(model: ModelInfo | null | undefined, target: Strength, chosen?: string | null): string | null {
  if (chosen && (!model || model.efforts?.includes(chosen))) return chosen;
  return autoEffort(model, target);
}

/** The tier that names each strength in an agent's mapping. */
const TIER_OF: Record<Strength, keyof Tiers> = { 3: 'strong', 2: 'standard', 1: 'fast' };

/**
 * True when the agent's tier mapping (the adapter's, or the user's `agents.setTiers`) names this model for its strength.
 * A tier saved before M6f may name a level too (`gpt-6-luna@low`): it names the model.
 */
function tierPick(model: ModelInfo, tiers: Tiers | null | undefined): boolean {
  const id = tiers?.[TIER_OF[strengthOf(model)]];
  return !!id && (id === model.id || splitEffort(id).base === model.id);
}

/**
 * The best of equally fitting models: free or plan before pay-per-token, then the one the agent's tier mapping names
 * for that strength, then the cheapest (catalog price, else the family table; unknown last), then the lower effort,
 * then catalog order.
 */
function bestOf(models: ModelInfo[], order: ModelInfo[], tiers?: Tiers | null): ModelInfo | null {
  const rank = (model: ModelInfo) =>
    [
      billingOf(model) === 'key' ? 1 : 0,
      tierPick(model, tiers) ? 0 : 1,
      modelPriceScore(model),
      effortRank(splitEffort(model.id).effort),
      order.indexOf(model),
    ] as const;
  return (
    [...models].sort((a, b) => {
      const [x, y] = [rank(a), rank(b)];
      return x[0] - y[0] || x[1] - y[1] || x[2] - y[2] || x[3] - y[3] || x[4] - y[4];
    })[0] ?? null
  );
}

/**
 * The model for work aiming at `target`: the closest strength at or above it (else the strongest there is), then the
 * best of those (`bestOf`: free or plan, the tier pick, the cheapest). `cap` is a ceiling on the model itself: with
 * only a 1 and a 3 and `cap: 2`, it picks the 1.
 */
export function pickModel(models: ModelInfo[], target: Strength, cap?: Strength, tiers?: Tiers | null): ModelInfo | null {
  if (!models.length) return null;
  let pool = cap ? models.filter((model) => strengthOf(model) <= cap) : models;
  if (!pool.length) {
    const lowest = Math.min(...models.map(strengthOf));
    pool = models.filter((model) => strengthOf(model) === lowest);
  }
  const reaching = pool.filter((model) => strengthOf(model) >= target);
  const strength = reaching.length ? Math.min(...reaching.map(strengthOf)) : Math.max(...pool.map(strengthOf));
  return bestOf(
    pool.filter((model) => strengthOf(model) === strength),
    models,
    tiers,
  );
}

/** The version a model shows: its id's, or its name's when the id is an alias (Claude Code's `sonnet`). */
const versionText = (model: ModelInfo) => (/\d/.test(splitEffort(model.id).base) ? model.id.slice(model.id.lastIndexOf('/') + 1) : model.label);

/**
 * The models that are the hinted one: the same id (OpenCode's with any provider), else the same name
 * (`claude-sonnet-5.5` = `claude-sonnet-5-5-high`), else the same family and version (`sonnet`, "Sonnet 5.5").
 */
export function hintMatches(models: ModelInfo[], hint: string): ModelInfo[] {
  const exact = models.filter((model) => model.id === hint || model.id.endsWith(`/${hint}`));
  if (exact.length) return exact;
  const key = nameKey(hint);
  const family = familyFromId(hint);
  const version = versionOf(hint.slice(hint.lastIndexOf('/') + 1));
  return models.filter(
    (model) => nameKey(model.id) === key || (!!version && model.family === family && versionOf(versionText(model)) === version),
  );
}

export interface HintedPick {
  hint: string;
  target: Strength;
  floor: Strength;
  cap?: Strength;
  /** Every agent's models, to learn the hinted model's family and strength when this agent doesn't offer it. */
  known: ModelInfo[];
  tiers?: Tiers | null;
}

/**
 * A `model:` hint on one agent's models: the hinted model when it's offered within the floor and cap (the one nearest
 * the target if several efforts match), else the same family's model nearest the hinted strength. Null when the agent
 * has nothing of that family: the caller picks as usual.
 */
export function pickHinted(models: ModelInfo[], { hint, target, floor, cap, known, tiers }: HintedPick): ModelInfo | null {
  const fits = (model: ModelInfo) => strengthOf(model) >= floor && (!cap || strengthOf(model) <= cap);
  const offered = hintMatches(models, hint).filter(fits);
  if (offered.length) return pickModel(offered, target, cap, tiers);
  const elsewhere = hintMatches(known, hint)[0];
  const family = elsewhere?.family ?? familyFromId(hint);
  const strength = elsewhere ? strengthOf(elsewhere) : target;
  const same = models.filter((model) => model.family === family && fits(model));
  if (!same.length) return null;
  const nearest = Math.min(...same.map((model) => Math.abs(strengthOf(model) - strength)));
  return bestOf(
    same.filter((model) => Math.abs(strengthOf(model) - strength) === nearest),
    models,
    tiers,
  );
}

/**
 * Decision 11 on the agent you chose: its pay-per-token models count only when paid fallback is on and under its cap
 * (`paidOk`), or when it has no free or plan model at all (Codex on an API key: you chose a key).
 */
export const keysAllowed = (models: ModelInfo[], paidOk: boolean): boolean => paidOk || models.every((model) => billingOf(model) === 'key');

/**
 * A model automatic picks may use while pay-per-token models aren't allowed: free or plan, or (M6f) a local or custom
 * provider's model the user gave a strength, since giving it one was their call to use it automatically.
 */
export const unmetered = (model: ModelInfo): boolean => billingOf(model) !== 'key' || model.auto === true;

/**
 * The automatic model per role among one agent's models, or one OpenCode provider's (`provider`), by the same rules
 * as routing on the agent you chose: pay-per-token models only as `keysAllowed` says (judged on that agent's or
 * provider's models), free and plan models before them when they fit equally, then the tier mapping's pick (`tiers`),
 * then the cheapest. `paidOk`: paid fallback is on and under its cap.
 */
export function roleDefaults(models: ModelInfo[], provider?: string, tiers?: Tiers | null, paidOk = false): Partial<Record<Role, string>> {
  const listed = provider ? models.filter((model) => model.id.startsWith(`${provider}/`)) : models;
  const pool = listed.filter((model) => automatic(model) && (keysAllowed(listed, paidOk) || unmetered(model)));
  const defaults: Partial<Record<Role, string>> = {};
  for (const role of Role.options) {
    const model = pickModel(pool, ROLE_TARGET[role], undefined, tiers);
    if (model) defaults[role] = model.id;
  }
  return defaults;
}
