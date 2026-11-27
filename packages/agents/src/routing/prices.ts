import type { ModelInfo, ModelPrice } from '@dashagent/types';

/**
 * ESTIMATES, used only for ≈ costs and for "cheapest" when routing: list prices per family, in US dollars per million
 * input and output tokens, for agents whose catalog has no price (Claude Code, Codex and Antigravity sign-ins, Codex on a
 * key). Each is the newest model of the family in the OpenCode catalog read on 2026-11-27 (GitHub Copilot's list
 * prices; `gpt` and `gpt-oss` from OpenRouter's). A family's models share one figure: Gemini 4 Neon is listed at 3/15
 * and Hydrogen at 1.5/7.5, but both count as `gemini`'s 2/10 here.
 */
export const FAMILY_PRICES: Readonly<Record<string, ModelPrice>> = {
  'claude-fable': { inputPerM: 8, outputPerM: 40 }, // claude-fable-5.2
  'claude-opus': { inputPerM: 4, outputPerM: 20 }, // claude-opus-5.5
  'claude-sonnet': { inputPerM: 2, outputPerM: 10 }, // claude-sonnet-5.5
  'claude-haiku': { inputPerM: 0.1, outputPerM: 0.5 }, // claude-haiku-5.5
  'gpt-astra': { inputPerM: 8, outputPerM: 40 }, // gpt-6.2-astra
  'gpt-sol': { inputPerM: 2, outputPerM: 10 }, // gpt-6.2-sol
  'gpt-terra': { inputPerM: 1, outputPerM: 5 }, // gpt-6.1-terra
  'gpt-luna': { inputPerM: 0.1, outputPerM: 0.5 }, // gpt-6-luna
  gpt: { inputPerM: 5, outputPerM: 30 }, // openai/gpt-5.5
  'gpt-oss': { inputPerM: 0.05, outputPerM: 0.25 }, // openai/gpt-oss-120b
  gemini: { inputPerM: 2, outputPerM: 10 }, // gemini-4-argon, gemini-4-carbon
  'gemini-flash': { inputPerM: 0.75, outputPerM: 3.75 }, // gemini-3.8-flash
};

/** The table's estimate for a family, or null when the family isn't in it. */
export function familyPrice(family: string | null | undefined): ModelPrice | null {
  return family ? (FAMILY_PRICES[family] ?? null) : null;
}

/** One number to compare prices by: input plus output, per million tokens. */
export function priceScore(price: ModelPrice | null | undefined): number {
  return price ? price.inputPerM + price.outputPerM : Number.POSITIVE_INFINITY;
}

/** A model's price for comparing: the catalog's, else the family table's, else unknown (sorts last). Free is 0. */
export function modelPriceScore(model: ModelInfo): number {
  if (model.free || model.billing === 'free') return 0;
  return priceScore(model.price ?? familyPrice(model.family));
}
