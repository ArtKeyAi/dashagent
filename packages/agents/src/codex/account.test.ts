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

  it('lists each model at three efforts and picks tiers from the plan\'s list', () => {
    const free = ModelListReply.parse(resultOf('account', 'model/list')).data;
    const models = toModelInfo(free);
    expect(models.slice(0, 3).map((model) => model.id)).toEqual(['gpt-6-luna@low', 'gpt-6-luna@medium', 'gpt-6-luna@high']);
    expect(models[0]).toMatchObject({ id: 'gpt-6-luna@low', label: 'GPT-6-Luna (low)', description: 'Fast and affordable model for easier tasks.' });
    expect(defaultTiers(models)).toEqual({ strong: 'gpt-6-luna@high', standard: 'gpt-6-luna@medium', fast: 'gpt-6-luna@low' });

    const full = ModelListReply.parse(resultOf('signed-out', 'model/list')).data;
    expect(defaultTiers(toModelInfo(full))).toEqual({ strong: 'gpt-6-astra@high', standard: 'gpt-6.1-sol@medium', fast: 'gpt-6-luna@low' });
    expect(defaultModel(full)).toBe('gpt-6.1-sol@low');
  });

  it('splits a model id into model and effort', () => {
    expect(parseModel('gpt-6-luna@low')).toEqual({ model: 'gpt-6-luna', effort: 'low' });
    expect(parseModel('gpt-6-luna')).toEqual({ model: 'gpt-6-luna', effort: 'medium' });
  });
});
