import { describe, expect, it } from 'vitest';
import { defaultTiers, initModels, parseAuthStatus, toModelInfo, usageFromGetUsage } from './account';
import { readFixture } from './test-fixtures';

/** The `initialize` and `get_usage` replies from a recorded run. */
function controlReplies() {
  const lines = readFixture('control');
  const sent = new Map(
    lines.filter((line) => line.dir === 'in').map((line) => [line.msg['request_id'], (line.msg['request'] as { subtype: string }).subtype]),
  );
  const replies = new Map<string, Record<string, unknown>>();
  for (const line of lines) {
    if (line.dir !== 'out' || line.msg['type'] !== 'control_response') continue;
    const response = line.msg['response'] as { request_id: string; response: Record<string, unknown> };
    replies.set(sent.get(response.request_id) ?? '', response.response);
  }
  return replies;
}

describe('Claude Code account', () => {
  it('reads sign-in state, method and plan from `claude auth status`, never account fields', () => {
    const stdout = JSON.stringify({
      loggedIn: true,
      authMethod: 'claude.ai',
      apiProvider: 'firstParty',
      email: 'someone@example.com',
      orgId: 'org',
      orgName: 'Org',
      subscriptionType: 'team',
    });
    expect(parseAuthStatus(stdout, 0)).toEqual({ state: 'signedIn', method: 'claude.ai', plan: 'team' });
    expect(parseAuthStatus(JSON.stringify({ loggedIn: false, authMethod: 'none' }), 1)).toEqual({ state: 'signedOut', method: null, plan: null });
    expect(parseAuthStatus('', 1)).toEqual({ state: 'signedOut', method: null, plan: null });
    expect(parseAuthStatus('crashed', 2)).toEqual({ state: 'unknown', method: null, plan: null });
  });

  it('lists models from initialize, without the default alias, and picks opus, sonnet and haiku as tiers', () => {
    const models = toModelInfo(initModels(controlReplies().get('initialize')));
    expect(models.map((model) => model.id).slice(0, 4)).toEqual(['opus', 'fable', 'sonnet', 'haiku']);
    expect(models.find((model) => model.id === 'haiku')).toMatchObject({ id: 'haiku', label: 'Haiku 5.5', description: 'Fastest for quick answers' });
    expect(models.some((model) => model.id === 'default')).toBe(false);
    expect(defaultTiers(models)).toEqual({ strong: 'opus', standard: 'sonnet', fast: 'haiku' });
    // M6f: the levels `--effort` takes for each model; a model without effort has none to choose.
    expect(models.find((model) => model.id === 'opus')?.efforts).toEqual(['low', 'medium', 'high', 'xhigh', 'max']);
    expect(models.find((model) => model.id === 'claude-opus-4-6')?.efforts).toEqual(['low', 'medium', 'high', 'max']);
    expect(models.find((model) => model.id === 'claude-haiku-4-5-20251001')?.efforts).toBeUndefined();
    expect(defaultTiers([])).toBeNull();
  });

  it('reads the five-hour and weekly windows from get_usage as percents with ISO reset times', () => {
    expect(usageFromGetUsage(controlReplies().get('get_usage'), 5)).toEqual({
      windows: [
        { id: 'five_hour', label: '5-hour limit', usedPercent: 27, resetsAt: Date.parse('2026-11-25T06:59:59.970619+00:00'), kind: 'fiveHour' },
        { id: 'seven_day', label: 'Weekly limit', usedPercent: 28, resetsAt: Date.parse('2026-11-29T12:59:59.970640+00:00'), kind: 'weekly' },
      ],
      checkedAt: 5,
    });
    expect(usageFromGetUsage({ rate_limits_available: false }, 5)).toBeNull();
    expect(usageFromGetUsage(undefined, 5)).toBeNull();
  });
});
