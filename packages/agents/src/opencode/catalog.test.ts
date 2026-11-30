import { describe, expect, it } from 'vitest';
import type { ProviderEndpoint } from '../adapter';
import { activeProviders, connectedDefault, defaultModelId, defaultTiers, splitModelId, toModels } from './catalog';
import { readJson } from './test-fixtures';

/** A names-only copy of a real catalog: OpenCode Go, OpenCode, GitHub Copilot and part of OpenRouter. */
const catalog = readJson<{ providers: unknown; models: unknown; defaultModel: unknown }>('catalog.json');
/** The engine's live answers with keys for presets and three endpoints in the config (fixtures/providers.json). */
const live = readJson<{ providers: unknown; models: unknown }>('providers.json');

describe('Model engine catalog', () => {
  const providers = activeProviders(catalog.providers);
  const defaultId = defaultModelId(catalog.defaultModel);
  const models = toModels(catalog.models, providers, defaultId);

  it('lists the connected providers\' tool-capable models as provider/model ids', () => {
    expect(providers).toEqual(['opencode', 'github-copilot', 'openrouter', 'opencode-go']);
    expect(defaultId).toBe('openrouter/upstage/solar-mini-4-5');
    expect(models.find((model) => model.id === 'opencode-go/hy4-flash-free')).toMatchObject({ description: 'Free', provider: 'opencode-go' });
    expect(models.find((model) => model.id === defaultId)?.description).toBe('$0.01 / $0.04 per million tokens · default');
    expect(toModels(catalog.models, ['opencode-go'], null).every((model) => model.id.startsWith('opencode-go/'))).toBe(true);
    expect(connectedDefault(catalog.defaultModel, ['opencode-go'])).toBeNull();
  });

  it('labels a preset\'s model without its provider, lists its variants as thinking levels, and leaves siblings out', () => {
    const listed = toModels(live.models, ['opencode-go', 'zai'], null);
    expect(listed.find((model) => model.id === 'opencode-go/qwen4-max')).toMatchObject({
      label: 'Qwen4 Max',
      provider: 'opencode-go',
      billing: 'plan',
      efforts: ['none', 'low', 'high', 'xhigh'],
    });
    // A Z.ai key also switches on Zhipu AI, and an OpenCode Go key OpenCode Zen: neither is connected.
    expect(new Set(listed.map((model) => model.provider))).toEqual(new Set(['opencode-go', 'zai']));
  });

  it('lists only the models the user gave a local or custom provider, with their strength, auto and billing', () => {
    const endpoints: ProviderEndpoint[] = [
      { id: 'lmstudio', name: 'LM Studio', kind: 'local', baseUrl: 'http://127.0.0.1:1234/v1', models: [{ id: 'qwen3-coder-30b', name: 'Qwen3 Coder', strength: 'strong' }] },
      { id: 'ollama', name: 'Ollama', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1', models: [{ id: 'llama3.2', strength: null }] },
      { id: 'custom-acme', name: 'Acme', kind: 'custom', baseUrl: 'https://api.acme.test/v1', models: [{ id: 'acme-1', strength: 'fast' }] },
    ];
    const listed = toModels(live.models, [], null, endpoints);
    // The engine adds its own LM Studio catalog to the config's; only the user's model stays.
    expect(listed.map((model) => model.id)).toEqual(['lmstudio/qwen3-coder-30b', 'ollama/llama3.2', 'custom-acme/acme-1']);
    expect(listed[0]).toMatchObject({ label: 'Qwen3 Coder', strength: 3, auto: true, billing: 'free', free: true, price: null, provider: 'lmstudio' });
    expect(listed[1]).toMatchObject({ label: 'llama3.2', auto: false, billing: 'free' });
    expect(listed[1]?.strength).toBeUndefined();
    expect(listed[2]).toMatchObject({ label: 'Acme One', strength: 1, auto: true, billing: 'key', free: false, price: null });
    expect(listed.every((model) => model.efforts === undefined)).toBe(true);
  });

  it('picks a free, speed-named model for fast and the engine\'s default for standard and strong, never a pick-only model', () => {
    expect(defaultTiers(models)).toEqual({ strong: defaultId, standard: defaultId, fast: 'opencode-go/hy4-flash-free' });
    expect(defaultTiers([])).toBeNull();
    expect(defaultTiers([{ id: 'ollama/llama3.2', label: 'llama3.2', description: null, free: true, billing: 'free', auto: false }])).toBeNull();
  });

  it('splits model ids at the first slash only', () => {
    expect(splitModelId('openrouter/google/gemma-4-31b-it:free')).toEqual({ providerID: 'openrouter', id: 'google/gemma-4-31b-it:free' });
    expect(splitModelId('no-provider')).toBeNull();
  });
});
