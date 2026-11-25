import { describe, expect, it } from 'vitest';
import { defaultTiers, planOf } from './antigravity';
import { configShows, modelWrites, readConfig, toModelInfo } from './models';
import { readFixture, replyTo } from './test-fixtures';

const newSession = replyTo('session-new', 'session/new') as { configOptions: unknown };
const config = readConfig(newSession.configOptions);

describe('models', () => {
  it('selects a concrete model as family plus thinking level', () => {
    expect(modelWrites(config, 'gemini-3.8-flash-low')).toEqual([
      { configId: 'model', value: 'gemini-3.8-flash' },
      { configId: 'thought_level', value: 'low' },
    ]);
    expect(modelWrites(config, 'gpt-oss-120b-medium')).toEqual([{ configId: 'model', value: 'gpt-oss-120b-medium' }]);
    expect(modelWrites(config, 'no-such-model')).toBeNull();
  });

  it('confirms the switch from the last config reply', () => {
    const replies = readFixture('set-config-option').filter((line) => line.dir === 'in').map((line) => line.msg.result as { configOptions: unknown });
    const writes = modelWrites(config, 'gemini-3.8-flash-low') ?? [];
    expect(configShows(readConfig(replies[0]?.configOptions), writes)).toBe(false);
    expect(configShows(readConfig(replies.at(-1)?.configOptions), writes)).toBe(true);
  });

  it('lists models, tiers and the plan from session/new', () => {
    const models = toModelInfo(newSession);
    expect(models).toHaveLength(27);
    expect(models).toContainEqual({ id: 'gemini-3.8-flash-low', label: 'Gemini 3.8 Flash (Low)', description: null });
    expect(defaultTiers(models)).toEqual({ strong: 'gemini-4-neon-high', standard: 'gemini-4-argon-medium', fast: 'gemini-3.8-flash-low' });
    expect(planOf(newSession)).toBe('Google AI Pro');
  });
});
