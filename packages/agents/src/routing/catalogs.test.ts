import { describe, expect, it } from 'vitest';
import type { ModelInfo } from '@dashagent/types';
import { defaultTiers as agyTiers } from '../acp/antigravity';
import { defaultTiers as claudeTiers, initModels, toModelInfo as claudeModels } from '../claude/account';
import { defaultTiers as codexTiers, toModelInfo as codexModels } from '../codex/account';
import { ModelListReply } from '../codex/protocol';
import { resultOf } from '../codex/test-fixtures';
import { defaultTiers as opencodeTiers } from '../opencode/catalog';
import { cueStrength, familyFromId } from './families';
import { catalogStrengths } from './strength';
import { claudeInit, models } from './test-fixtures';

const byId = (list: ModelInfo[], id: string) => list.find((model) => model.id === id);

describe('adapter catalogs for routing', () => {
  it.each([
    ['claude', models.claude, claudeTiers],
    ['codex (full plan)', models.codex, codexTiers],
    ['codex (free plan)', models.codexFree, codexTiers],
    ['antigravity', models.antigravity, agyTiers],
  ] as const)('%s: the adapter\'s strong, standard and fast picks are strength 3, 2 and 1', (_, list, tiers) => {
    const picks = tiers(list)!;
    expect([byId(list, picks.strong)?.strength, byId(list, picks.standard)?.strength, byId(list, picks.fast)?.strength]).toEqual([3, 2, 1]);
  });

  it('falls back to name cues when the tier mapping is missing a model (a Claude list without `opus`)', () => {
    const withoutOpus = claudeModels(initModels(claudeInit()).filter((model) => model.value !== 'opus'));
    expect([byId(withoutOpus, 'claude-opus-5')?.strength, byId(withoutOpus, 'sonnet')?.strength, byId(withoutOpus, 'haiku')?.strength]).toEqual([3, 2, 1]);
  });

  it('names one model\'s family the same on every agent', () => {
    expect(byId(models.claude, 'sonnet')?.family).toBe('claude-sonnet');
    expect(byId(models.antigravity, 'claude-sonnet-5-5-high')?.family).toBe('claude-sonnet');
    expect(byId(models.opencode, 'github-copilot/claude-sonnet-5.5')?.family).toBe('claude-sonnet');
    expect(byId(models.codex, 'gpt-6-luna@low')?.family).toBe(byId(models.opencode, 'github-copilot/gpt-6-luna')?.family);
    expect(byId(models.antigravity, 'gemini-4-argon-medium')?.family).toBe('gemini');
  });

  it.each([
    ['gpt-6.1-sol@high', 'gpt-sol'],
    ['claude-haiku-4-5-20251001', 'claude-haiku'],
    ['gemini-3.8-flash-low', 'gemini-flash'],
    ['gemini-4-neon-high', 'gemini'],
    ['gpt-oss-120b-medium', 'gpt-oss'],
    ['openrouter/google/gemma-4-31b-it:free', 'gemma-it'],
    ['seaglass-alpha-free', 'seaglass-alpha'],
  ])('family of %s is %s', (id, family) => {
    expect(familyFromId(id)).toBe(family);
  });

  it.each([
    ['gemini', null],
    ['gemini-flash gemini-3.8-flash', 1],
    ['gpt-luna gpt-6-luna-pro', null],
    ['qwen-max qwen4-max', 3],
    ['minimax-m minimax-m3', null],
    ['claude-opus claude-opus-4.8-fast', 3],
    ['solar-mini-4-5', 1],
  ] as const)('name cue of "%s" is %s', (text, strength) => {
    expect(cueStrength(text)).toBe(strength);
  });

  it('places an OpenCode model by name cue, then price within its provider, and caps models without reasoning at 2', () => {
    const entry = (id: string, input: number, extra: { family?: string; reasoning?: boolean; free?: boolean } = {}) => ({
      provider: 'p',
      id,
      family: extra.family ?? id,
      price: { inputPerM: input, outputPerM: input * 5 },
      free: extra.free ?? false,
      reasoning: extra.reasoning ?? true,
    });
    const strengths = catalogStrengths([
      entry('alpha', 1),
      entry('beta', 1),
      entry('gamma', 2.5),
      entry('delta', 0.2),
      entry('zeta-pro', 0.2),
      entry('eta-mini', 2.5),
      entry('theta-max', 3, { reasoning: false }),
      entry('iota', 0, { free: true }),
    ]);
    expect(strengths).toEqual([2, 2, 3, 1, 2, 2, 2, 1]);
  });

  it('reads OpenCode prices, free models, context and billing per provider from the catalog', () => {
    const list = models.opencode;
    // `cost[0]` is the base price; the >100k-token tier is ignored.
    expect(byId(list, 'opencode-go/claude-haiku-5-5')).toMatchObject({ price: { inputPerM: 0.1, outputPerM: 0.5 }, billing: 'plan', free: false, contextTokens: 1_000_000 });
    expect(byId(list, 'opencode/seaglass-alpha-free')).toMatchObject({ free: true, billing: 'free', family: 'seaglass-alpha' });
    expect(byId(list, 'opencode-go/beam-free')).toMatchObject({ free: true, billing: 'free' });
    expect(byId(list, 'github-copilot/claude-sonnet-5.5')).toMatchObject({ billing: 'plan', price: { inputPerM: 2, outputPerM: 10 } });
    expect(byId(list, 'openrouter/anthropic/claude-sonnet-5.5')).toMatchObject({ billing: 'key', free: false });
    expect(byId(list, 'openrouter/google/gemma-4-31b-it:free')).toMatchObject({ billing: 'free', free: true });
    // OpenRouter's routers list 0/0 but can route to paid models.
    expect(byId(list, 'openrouter/openrouter/auto')).toMatchObject({ billing: 'key', free: false, price: null });
    expect(byId(list, 'openrouter/openrouter/fusion')).toBeUndefined();
    // A cheap "pro" without reasoning variants isn't the strongest.
    expect(byId(list, 'opencode-go/mimo-v2.6-pro')?.strength).toBe(2);
    expect(byId(list, 'opencode-go/mimo-v2.6-pro')?.description).toBe('$0.435 / $0.87 per million tokens');
  });

  it('keys OpenCode models by id, so Copilot\'s Opus 4.8 and Opus 4.8 Fast stay two models', () => {
    const ids = models.opencode.map((model) => model.id);
    expect(ids).toContain('github-copilot/claude-opus-4.8');
    expect(ids).toContain('github-copilot/claude-opus-4.8-fast');
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('keeps OpenCode\'s tiers from the new fields: a free speed-named fast model and the user\'s default', () => {
    expect(opencodeTiers(models.opencode)).toEqual({
      strong: 'opencode/seaglass-alpha-free',
      standard: 'opencode/seaglass-alpha-free',
      fast: 'opencode-go/hy4-flash-free',
    });
  });

  it('bills Codex by its sign-in: plan on ChatGPT, key on an API key, unknown otherwise', () => {
    const listed = ModelListReply.parse(resultOf('account', 'model/list')).data;
    expect(new Set(codexModels(listed, 'key').map((model) => model.billing))).toEqual(new Set(['key']));
    expect(codexModels(listed).every((model) => model.billing === undefined)).toBe(true);
    expect(models.codex.every((model) => model.billing === 'plan')).toBe(true);
  });
});
