import { describe, expect, it } from 'vitest';
import { defaultTiers, planOf } from './antigravity';
import { configShows, modelWrites, readConfig, toModelInfo } from './models';
import { readFixture, replyTo } from './test-fixtures';

const newSession = replyTo('session-new', 'session/new') as { configOptions: unknown };
const config = readConfig(newSession.configOptions);

describe('models', () => {
  it('selects a model as its family plus the thinking level, and still reads an id from before M6f', () => {
    expect(modelWrites(config, 'gemini-3.8-flash', 'low')).toEqual([
      { configId: 'model', value: 'gemini-3.8-flash' },
      { configId: 'thought_level', value: 'low' },
    ]);
    expect(modelWrites(config, 'gemini-4-neon')).toEqual([{ configId: 'model', value: 'gemini-4-neon' }]);
    // An old id names its level; the session's own level wins over it.
    expect(modelWrites(config, 'gemini-4-neon-high')).toEqual([
      { configId: 'model', value: 'gemini-4-neon' },
      { configId: 'thought_level', value: 'high' },
    ]);
    expect(modelWrites(config, 'gemini-4-neon-high', 'xhigh')?.[1]).toEqual({ configId: 'thought_level', value: 'xhigh' });
    expect(modelWrites(config, 'gpt-oss-120b-medium')).toEqual([{ configId: 'model', value: 'gpt-oss-120b-medium' }]);
    expect(modelWrites(config, 'gemini-4-neon', 'ultra')).toBeNull();
    expect(modelWrites(config, 'no-such-model')).toBeNull();
  });

  it('confirms the switch from the last config reply', () => {
    const replies = readFixture('set-config-option').filter((line) => line.dir === 'in').map((line) => line.msg.result as { configOptions: unknown });
    const writes = modelWrites(config, 'gemini-3.8-flash', 'low') ?? [];
    expect(configShows(readConfig(replies[0]?.configOptions), writes)).toBe(false);
    expect(configShows(readConfig(replies.at(-1)?.configOptions), writes)).toBe(true);
  });

  it('lists each family once with its thinking levels, tiers and the plan from session/new', () => {
    const models = toModelInfo(newSession);
    expect(models).toHaveLength(11);
    expect(models).toContainEqual({ id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', description: null, efforts: ['low', 'medium', 'high'] });
    expect(models.find((model) => model.id === 'gemini-4-neon')?.efforts).toEqual(['low', 'medium', 'high', 'xhigh']);
    expect(models).toContainEqual({ id: 'gpt-oss-120b-medium', label: 'GPT-OSS 120B (Medium)', description: null });
    expect(defaultTiers(models)).toEqual({ strong: 'gemini-4-neon', standard: 'gemini-4-argon', fast: 'gemini-3.8-flash' });
    expect(planOf(newSession)).toBe('Google AI Pro');
  });
});
