import { describe, expect, it } from 'vitest';
import type { ProviderEndpoint } from '../adapter';
import { engineSetup, PROVIDER_PRESETS } from './providers';

const ollama: ProviderEndpoint = { id: 'ollama', name: 'Ollama', kind: 'local', baseUrl: 'http://127.0.0.1:11434/v1', models: [{ id: 'llama3.2', strength: 'fast' }] };
const acme: ProviderEndpoint = {
  id: 'custom-acme',
  name: 'Acme',
  kind: 'custom',
  baseUrl: 'https://api.acme.test/v1',
  models: [{ id: 'acme-1', name: 'Acme One', strength: null }],
};

describe('Model providers on the engine', () => {
  it('lists local servers first and gives every preset a key variable and an https key page', () => {
    expect(PROVIDER_PRESETS.slice(0, 2).map((item) => item.id)).toEqual(['ollama', 'lmstudio']);
    for (const item of PROVIDER_PRESETS.filter((each) => each.kind === 'preset')) {
      expect(item.keyEnv).toMatch(/^[A-Z][A-Z0-9_]+$/);
      expect(item.keyUrl).toMatch(/^https:\/\//);
    }
  });

  it("passes each connected preset's key under the variable the engine reads, the first preset winning a shared one", () => {
    const setup = engineSetup({ keys: { openrouter: 'k1', zai: 'k2', 'opencode-go': 'k3', opencode: 'k4', mystery: 'k5' }, endpoints: [] });
    expect(setup.secrets).toEqual({ OPENROUTER_API_KEY: 'k1', ZHIPU_API_KEY: 'k2', OPENCODE_API_KEY: 'k3' });
    expect(setup.connected).toEqual(['opencode-go', 'openrouter', 'zai', 'opencode']);
    expect(setup.names).toMatchObject({ zai: 'Z.ai', opencode: 'OpenCode Zen' });
    expect(setup.config).toEqual({});
  });

  it('writes local and custom endpoints as OpenAI-compatible providers, with a key only as a variable reference', () => {
    const setup = engineSetup({ keys: { 'custom-acme': 'acme-secret' }, endpoints: [ollama, acme] });
    expect(JSON.stringify(setup.config)).not.toContain('acme-secret');
    expect(setup.secrets).toEqual({ DASHAGENT_PROVIDER_KEY_CUSTOM_ACME: 'acme-secret' });
    expect(setup.connected).toEqual(['ollama', 'custom-acme']);
    expect(setup.config).toEqual({
      providers: {
        ollama: { name: 'Ollama', package: '@opencode/ai/providers/openai-compatible', settings: { baseURL: 'http://127.0.0.1:11434/v1' }, models: { 'llama3.2': {} } },
        'custom-acme': {
          name: 'Acme',
          env: ['DASHAGENT_PROVIDER_KEY_CUSTOM_ACME'],
          package: '@opencode/ai/providers/openai-compatible',
          settings: { baseURL: 'https://api.acme.test/v1' },
          models: { 'acme-1': { name: 'Acme One' } },
        },
      },
    });
  });
});
