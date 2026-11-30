import type { ProviderEndpoint } from '../adapter';

/**
 * M6f: the model providers the app offers on its engine (the private OpenCode 2.3.2). Ids, names and key variables
 * were read live from the engine's `GET /api/integration` and `GET /api/provider` with the app's sealed profile
 * (`OPENCODE_DISABLE_MODELS_FETCH=1`, `OPENCODE_DISABLE_FREE_MODELS=1`): every preset here is listed, with models, when
 * its variable is set. Names are the app's own words ("Z.ai", "OpenCode Zen"), not always the engine's.
 */
export interface ProviderPreset {
  id: string;
  name: string;
  kind: 'local' | 'preset';
  /** One plain line on what it is. */
  description: string;
  /** The variable the engine reads the provider's key from; null for a local server. */
  keyEnv: string | null;
  /** Where the user gets a key (https); null for a local server. */
  keyUrl: string | null;
  /** A local server's OpenAI-compatible base URL; null for a preset. */
  baseUrl: string | null;
}

const local = (id: string, name: string, baseUrl: string): ProviderPreset => ({
  id,
  name,
  kind: 'local',
  description: `Models on this computer, through ${name}`,
  keyEnv: null,
  keyUrl: null,
  baseUrl,
});

const preset = (id: string, name: string, description: string, keyEnv: string, keyUrl: string): ProviderPreset => ({
  id,
  name,
  kind: 'preset',
  description,
  keyEnv,
  keyUrl,
  baseUrl: null,
});

/** Local servers first, then the presets in the order the page lists them. */
export const PROVIDER_PRESETS: readonly ProviderPreset[] = [
  local('ollama', 'Ollama', 'http://127.0.0.1:11434/v1'),
  local('lmstudio', 'LM Studio', 'http://127.0.0.1:1234/v1'),
  preset('opencode-go', 'OpenCode Go', 'A monthly plan for open coding models (GLM, Kimi, Qwen and more)', 'OPENCODE_API_KEY', 'https://opencode.ai/auth'),
  preset('openrouter', 'OpenRouter', 'Hundreds of models from many providers behind one key', 'OPENROUTER_API_KEY', 'https://openrouter.ai/settings/keys'),
  preset('zai', 'Z.ai', 'GLM models from Z.ai', 'ZHIPU_API_KEY', 'https://z.ai/manage-apikey/apikey-list'),
  preset('openai', 'OpenAI', 'GPT models on your OpenAI API key', 'OPENAI_API_KEY', 'https://platform.openai.com/api-keys'),
  preset('anthropic', 'Anthropic', 'Claude models on your Anthropic API key', 'ANTHROPIC_API_KEY', 'https://platform.claude.com/settings/keys'),
  preset('google', 'Google Gemini', 'Gemini models from Google AI Studio', 'GEMINI_API_KEY', 'https://aistudio.google.com/apikey'),
  preset('deepseek', 'DeepSeek', "DeepSeek's chat and reasoning models", 'DEEPSEEK_API_KEY', 'https://platform.deepseek.com/api_keys'),
  preset('mistral', 'Mistral', 'Mistral and Codestral models', 'MISTRAL_API_KEY', 'https://console.mistral.ai/api-keys'),
  preset('xai', 'xAI', 'Grok models', 'XAI_API_KEY', 'https://console.x.ai'),
  preset('groq', 'Groq', 'Open models on very fast hardware', 'GROQ_API_KEY', 'https://console.groq.com/keys'),
  // The same variable as OpenCode Go: one OpenCode key serves both.
  preset('opencode', 'OpenCode Zen', 'Pay-as-you-go models picked and tested for coding', 'OPENCODE_API_KEY', 'https://opencode.ai/auth'),
  preset('togetherai', 'Together AI', 'Hosted open models', 'TOGETHER_API_KEY', 'https://api.together.ai/settings/api-keys'),
  preset('fireworks-ai', 'Fireworks AI', 'Fast hosting for open models', 'FIREWORKS_API_KEY', 'https://app.fireworks.ai/settings/users/api-keys'),
  preset('cerebras', 'Cerebras', 'Open models at very high speed', 'CEREBRAS_API_KEY', 'https://cloud.cerebras.ai'),
  preset('moonshotai', 'Moonshot AI (Kimi)', 'Kimi models from Moonshot AI', 'MOONSHOT_API_KEY', 'https://platform.moonshot.ai/console/api-keys'),
  preset('alibaba', 'Alibaba Cloud (Qwen)', 'Qwen models on Alibaba Cloud Model Studio', 'DASHSCOPE_API_KEY', 'https://modelstudio.console.alibabacloud.com/?tab=playground#/api-key'),
  preset('deepinfra', 'DeepInfra', 'Low-cost hosting for open models', 'DEEPINFRA_API_KEY', 'https://deepinfra.com/dash/api_keys'),
  preset('huggingface', 'Hugging Face', 'Open models through Hugging Face Inference Providers', 'HF_TOKEN', 'https://huggingface.co/settings/tokens'),
  preset('minimax', 'MiniMax', 'MiniMax models', 'MINIMAX_API_KEY', 'https://platform.minimax.io/user-center/basic-information/interface-key'),
];

export const presetOf = (id: string): ProviderPreset | undefined => PROVIDER_PRESETS.find((item) => item.id === id);

/** The engine's package for any OpenAI-compatible endpoint (local servers and custom providers). */
export const OPENAI_COMPATIBLE = '@opencode/ai/providers/openai-compatible';

/** The variable a local or custom provider's key travels in. Our own name, so no other provider reads it. */
export const endpointKeyEnv = (id: string) => `DASHAGENT_PROVIDER_KEY_${id.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`;

/** What the app connected, as the engine needs it: keys by provider id, and the endpoints the user saved. */
export interface EngineProviders {
  keys: Record<string, string>;
  endpoints: ProviderEndpoint[];
}

export interface EngineSetup {
  /** The session config's `providers` block (endpoints only; presets are built in). No key is in it. */
  config: Record<string, unknown>;
  /** Key variables for the server's env only: presets under the engine's own names, endpoints under ours. */
  secrets: Record<string, string>;
  /** The providers the app connected: presets with a key, and every saved endpoint. */
  connected: string[];
  /** Each connected provider's name, for errors in plain words. */
  names: Record<string, string>;
}

/**
 * Connected presets pass their key under the variable the engine reads (the first preset wins a shared variable).
 * Local and custom providers become OpenAI-compatible entries in the config, their key (if any) referenced by a
 * variable of ours. A sibling the engine also switches on from a shared variable (Zhipu AI from Z.ai's key) isn't
 * connected: the catalog lists only `connected`.
 */
export function engineSetup({ keys, endpoints }: EngineProviders): EngineSetup {
  const secrets: Record<string, string> = {};
  const connected: string[] = [];
  const names: Record<string, string> = {};
  for (const item of PROVIDER_PRESETS) {
    const value = keys[item.id];
    if (!item.keyEnv || !value) continue;
    secrets[item.keyEnv] ??= value;
    connected.push(item.id);
    names[item.id] = item.name;
  }
  const providers: Record<string, unknown> = {};
  for (const endpoint of endpoints) {
    const value = keys[endpoint.id];
    const env = endpointKeyEnv(endpoint.id);
    if (value) secrets[env] = value;
    providers[endpoint.id] = {
      name: endpoint.name,
      ...(value ? { env: [env] } : {}),
      package: OPENAI_COMPATIBLE,
      settings: { baseURL: endpoint.baseUrl },
      models: Object.fromEntries(endpoint.models.map((model) => [model.id, model.name ? { name: model.name } : {}])),
    };
    connected.push(endpoint.id);
    names[endpoint.id] = endpoint.name;
  }
  return { config: endpoints.length ? { providers } : {}, secrets, connected, names };
}
