import type { ModelInfo } from '@dashagent/types';
import { familyPrice } from './prices';

export interface CostInput {
  model: ModelInfo;
  inputTokens?: number | null;
  outputTokens?: number | null;
  /** The prompt and reply text's length, when the agent reported no tokens: about 4 characters a token. */
  textChars?: number | null;
}

export interface CostEstimate {
  usd: number;
  /** On a plan: the work spends quota, not money, so the figure is what it would cost on a key. */
  notional: boolean;
  /** Tokens counted from text length or missing, or no known price (then 0). Prices themselves are list prices. */
  estimated: boolean;
}

/**
 * The ≈ cost of a piece of work: tokens × the model's price per million (the catalog's, else the family table's). With
 * no tokens, the text length ÷ 4, priced halfway between input and output. Free models cost 0; plans are notional.
 */
export function estimateCost({ model, inputTokens, outputTokens, textChars }: CostInput): CostEstimate {
  const noTokens = (inputTokens === null || inputTokens === undefined) && (outputTokens === null || outputTokens === undefined);
  const fromText = noTokens && typeof textChars === 'number';
  const someMissing = !noTokens && (inputTokens == null || outputTokens == null);
  if (model.free || model.billing === 'free') return { usd: 0, notional: false, estimated: fromText };

  const price = model.price ?? familyPrice(model.family);
  const notional = model.billing === 'plan';
  if (!price) return { usd: 0, notional, estimated: true };

  const usd = fromText
    ? (Math.ceil((textChars ?? 0) / 4) * (price.inputPerM + price.outputPerM)) / 2 / 1_000_000
    : ((inputTokens ?? 0) * price.inputPerM + (outputTokens ?? 0) * price.outputPerM) / 1_000_000;
  return { usd, notional, estimated: fromText || someMissing || noTokens };
}
