import type { ModelPrice, Tiers } from '@dashagent/types';
import { cueStrength, effortRank } from './families';
import { priceScore } from './prices';

/** Strength is 1 (fast and cheap) to 3 (the strongest the agent offers). */
export type Strength = 1 | 2 | 3;

export const clampStrength = (value: number): Strength => (value <= 1 ? 1 : value >= 3 ? 3 : 2);

export interface TieredEntry {
  id: string;
  family: string;
  effort: string | null;
  price: ModelPrice | null;
}

const TIER_STRENGTH: Record<keyof Tiers, Strength> = { fast: 1, standard: 2, strong: 3 };
const NATURAL_EFFORT: Record<Strength, string> = { 1: 'low', 2: 'medium', 3: 'high' };

/**
 * Strengths on an agent with a tier mapping (Claude Code, Codex, Antigravity), so they always agree with it:
 * - the adapter's own strong, standard and fast picks are 3, 2 and 1;
 * - a model of a pick's family takes the pick's strength (the family's highest pick wins) at the pick's effort, and
 *   one less for each effort step below it (Codex's `gpt-6-astra@medium` is 2 when `@high` is the strong pick);
 * - a family no pick names is placed by its price against the picks' (the family table's estimates): at or above the
 *   strong pick's → 3, at or below the fast pick's → 1, else (or unknown) 2; with no picks at all, by its name cue
 *   (`claude-opus` 3, `claude-haiku` 1, else 2). Its own effort steps count from high, medium or low.
 */
export function tierStrengths(entries: TieredEntry[], tiers: Tiers | null): Strength[] {
  const picks = new Map<string, Strength>();
  const families = new Map<string, { strength: Strength; effort: string | null }>();
  const pickPrice: Partial<Record<keyof Tiers, number>> = {};
  for (const tier of ['fast', 'standard', 'strong'] as const) {
    const entry = tiers ? entries.find((item) => item.id === tiers[tier]) : undefined;
    if (!entry) continue;
    const strength = TIER_STRENGTH[tier];
    picks.set(entry.id, strength);
    pickPrice[tier] = priceScore(entry.price);
    const known = families.get(entry.family);
    if (!known || strength >= known.strength) families.set(entry.family, { strength, effort: entry.effort });
  }
  const strongPrice = pickPrice.strong ?? Number.POSITIVE_INFINITY;
  const fastPrice = pickPrice.fast ?? Number.POSITIVE_INFINITY;

  const familyOf = (entry: TieredEntry): { strength: Strength; effort: string | null } => {
    const known = families.get(entry.family);
    if (known) return known;
    const price = priceScore(entry.price);
    // With no picks to compare against (the mapping is missing a model), the family's name cue decides.
    const noPicks = !Number.isFinite(strongPrice) && !Number.isFinite(fastPrice);
    const strength: Strength = noPicks
      ? (cueStrength(entry.family) ?? 2)
      : !Number.isFinite(price)
        ? 2
        : Number.isFinite(strongPrice) && price >= strongPrice
          ? 3
          : Number.isFinite(fastPrice) && price <= fastPrice
            ? 1
            : 2;
    return { strength, effort: NATURAL_EFFORT[strength] };
  };

  return entries.map((entry) => {
    const pick = picks.get(entry.id);
    if (pick) return pick;
    const family = familyOf(entry);
    if (entry.effort === null || family.effort === null) return family.strength;
    return clampStrength(family.strength - Math.max(0, effortRank(family.effort) - effortRank(entry.effort)));
  });
}

export interface CatalogEntry {
  provider: string;
  id: string;
  family: string;
  price: ModelPrice | null;
  free: boolean;
  /** The catalog lists reasoning variants for it. */
  reasoning: boolean;
}

/**
 * Strengths on a catalog with no tier mapping (OpenCode), by provider:
 * - **name cue:** a family or id word `flash`, `mini`, `haiku`, `luna`, `air`, `small`, `nano`, `lite` or `lightning` → 1;
 *   `opus`, `astra`, `pro`, `max` or `large` → 3 (both or neither: no cue);
 * - **price band** against the provider's median priced model (input + output; at least 3 priced models): at or below a
 *   third of it → 1 (free models too), at or above twice it → 3, else 2;
 * - a cue wins, unless the band says the opposite end (a cheap "pro"), then 2; with neither, 2;
 * - **no reasoning variants** → at most 2.
 */
export function catalogStrengths(entries: CatalogEntry[]): Strength[] {
  const medians = new Map<string, number | null>();
  for (const provider of new Set(entries.map((entry) => entry.provider))) {
    const scores = entries
      .filter((entry) => entry.provider === provider && !entry.free && entry.price)
      .map((entry) => priceScore(entry.price))
      .sort((a, b) => a - b);
    medians.set(provider, scores.length >= 3 ? (scores[Math.floor(scores.length / 2)] ?? null) : null);
  }
  return entries.map((entry) => {
    const median = medians.get(entry.provider) ?? null;
    const score = entry.free ? 0 : entry.price ? priceScore(entry.price) : null;
    const band: Strength | null = median === null || median <= 0 || score === null ? null : score <= median / 3 ? 1 : score >= median * 2 ? 3 : 2;
    const cue = cueStrength(`${entry.family} ${entry.id}`);
    const strength: Strength = cue && band ? (Math.abs(cue - band) === 2 ? 2 : cue) : (cue ?? band ?? 2);
    return entry.reasoning ? strength : clampStrength(Math.min(strength, 2));
  });
}
