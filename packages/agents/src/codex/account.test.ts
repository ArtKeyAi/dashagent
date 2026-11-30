import { describe, expect, it } from 'vitest';
import { authFromAccount, defaultModel, defaultTiers, parseModel, toModelInfo, usageFromRateLimits } from './account';
import { AccountReply, ModelListReply, RateLimitsReply } from './protocol';
import { resultOf } from './test-fixtures';

describe('Codex account, usage and models', () => {
  it('reads the sign-in and plan, never the email', () => {
    const auth = authFromAccount(AccountReply.parse(resultOf('account', 'account/read')));
    expect(auth).toEqual({ state: 'signedIn', method: 'chatgpt', plan: 'free' });
    expect(authFromAccount(AccountReply.parse(resultOf('signed-out', 'account/read')))).toEqual({ state: 'signedOut', method: null, plan: null });
  });

  it('turns rate limits into plan windows', () => {
    const usage = usageFromRateLimits(RateLimitsReply.parse(resultOf('account', 'account/rateLimits/read')).rateLimits, 1);
    expect(usage).toEqual({ windows: [{ id: 'primary', label: '30-day', usedPercent: 2, resetsAt: 1797815361000, kind: 'other' }], checkedAt: 1 });
  });

  it('lists each model once with the efforts Codex offers for it, and picks tiers from the plan\'s list', () => {
    const free = ModelListReply.parse(resultOf('account', 'model/list')).data;
    const models = toModelInfo(free);
    expect(models.map((model) => model.id)).toEqual(['gpt-6-luna', 'gpt-5.6-terra', 'gpt-5.6-luna']);
    expect(models[0]).toMatchObject({
      id: 'gpt-6-luna',
      label: 'GPT-6-Luna',
      description: 'Fast and affordable model for easier tasks.',
      efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
      defaultEffort: 'medium',
    });
    expect(models[1]?.efforts).toEqual(['low', 'medium', 'high', 'xhigh', 'max', 'ultra']);
    expect(defaultTiers(models)).toEqual({ strong: 'gpt-6-luna', standard: 'gpt-6-luna', fast: 'gpt-6-luna' });

    const full = ModelListReply.parse(resultOf('signed-out', 'model/list')).data;
    expect(defaultTiers(toModelInfo(full))).toEqual({ strong: 'gpt-6-astra', standard: 'gpt-6.1-sol', fast: 'gpt-6-luna' });
    expect(toModelInfo(full).find((model) => model.id === 'gpt-6.1-sol')?.defaultEffort).toBe('low');
    expect(defaultModel(full)).toBe('gpt-6.1-sol');
  });

  it('still reads an id saved with its effort as model and effort', () => {
    expect(parseModel('gpt-6-luna@low')).toEqual({ model: 'gpt-6-luna', effort: 'low' });
    expect(parseModel('gpt-6-luna')).toEqual({ model: 'gpt-6-luna', effort: null });
  });
});
