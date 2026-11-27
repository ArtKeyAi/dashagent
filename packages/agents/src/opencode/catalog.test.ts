import { describe, expect, it } from 'vitest';
import { activeProviders, defaultModelId, defaultTiers, splitModelId, toModels } from './catalog';
import { readJson } from './test-fixtures';

/** A names-only copy of a real catalog: OpenCode Go, OpenCode, GitHub Copilot and part of OpenRouter. */
const catalog = readJson<{ providers: unknown; models: unknown; defaultModel: unknown }>('catalog.json');

describe('OpenCode catalog', () => {
  const providers = activeProviders(catalog.providers);
  const defaultId = defaultModelId(catalog.defaultModel);
  const models = toModels(catalog.models, providers, defaultId);

  it('lists active providers and their tool-capable models as provider/model ids', () => {
    expect(providers).toEqual(['opencode', 'github-copilot', 'openrouter', 'opencode-go']);
    expect(defaultId).toBe('openrouter/upstage/solar-mini-4-5');
    expect(models.find((model) => model.id === 'opencode-go/hy4-flash-free')).toMatchObject({
      id: 'opencode-go/hy4-flash-free',
      label: expect.stringContaining('(opencode-go)') as unknown as string,
      description: 'Free',
    });
    expect(models.find((model) => model.id === defaultId)?.description).toBe('$0.01 / $0.04 per million tokens · your OpenCode default');
    expect(toModels(catalog.models, ['opencode-go'], null).every((model) => model.id.startsWith('opencode-go/'))).toBe(true);
  });

  it('picks a free, speed-named model for fast and the user\'s default for standard and strong', () => {
    expect(defaultTiers(models)).toEqual({ strong: defaultId, standard: defaultId, fast: 'opencode-go/hy4-flash-free' });
    expect(defaultTiers([])).toBeNull();
  });

  it('splits model ids at the first slash only', () => {
    expect(splitModelId('openrouter/google/gemma-4-31b-it:free')).toEqual({ providerID: 'openrouter', id: 'google/gemma-4-31b-it:free' });
    expect(splitModelId('no-provider')).toBeNull();
  });
});
