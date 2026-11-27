import { describe, expect, it } from 'vitest';
import type { ModelInfo } from '@dashagent/types';
import { estimateCost } from './cost';
import { models } from './test-fixtures';

const model = (id: string, list: ModelInfo[] = models.opencode) => list.find((item) => item.id === id)!;

describe('estimateCost', () => {
  it('prices tokens at the catalog price on a key', () => {
    expect(estimateCost({ model: model('openrouter/anthropic/claude-sonnet-5.5'), inputTokens: 1_000_000, outputTokens: 100_000 })).toEqual({
      usd: 3,
      notional: false,
      estimated: false,
    });
  });

  it('prices a plan\'s tokens at the family table\'s list price, as notional', () => {
    expect(estimateCost({ model: model('sonnet', models.claude), inputTokens: 200_000, outputTokens: 20_000 })).toEqual({
      usd: 0.6,
      notional: true,
      estimated: false,
    });
  });

  it('counts text length ÷ 4 when there are no tokens, halfway between input and output prices', () => {
    expect(estimateCost({ model: model('github-copilot/claude-opus-5.5'), textChars: 40_000 })).toEqual({ usd: 0.12, notional: true, estimated: true });
  });

  it('costs nothing on a free model, and estimates nothing without a price', () => {
    expect(estimateCost({ model: model('opencode/seaglass-alpha-free'), inputTokens: 1_000_000, outputTokens: 1_000_000 })).toEqual({ usd: 0, notional: false, estimated: false });
    expect(estimateCost({ model: model('openrouter/openrouter/auto'), inputTokens: 1000, outputTokens: 1000 })).toEqual({ usd: 0, notional: false, estimated: true });
  });
});
