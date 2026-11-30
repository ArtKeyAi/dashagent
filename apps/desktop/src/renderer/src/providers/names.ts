import type { AgentInfo, ModelInfo, ProviderInfo } from '@dashagent/types';

/**
 * Model providers by name (M6f). The app's own engine (agent `opencode`) never shows by name: its models read
 * "GLM-5 on OpenRouter". Names come from `providers.list` when the renderer has seen it, else from the ids the engine
 * is known to use, else the id turned into words.
 */

const known: Record<string, string> = {
  ollama: 'Ollama',
  lmstudio: 'LM Studio',
  openrouter: 'OpenRouter',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  google: 'Google Gemini',
  deepseek: 'DeepSeek',
  mistral: 'Mistral',
  xai: 'xAI',
  groq: 'Groq',
  zai: 'Z.ai',
  'zai-coding-plan': 'Z.ai Coding Plan',
  zhipuai: 'Zhipu AI',
  moonshotai: 'Moonshot AI',
  togetherai: 'Together AI',
  fireworks: 'Fireworks AI',
  'fireworks-ai': 'Fireworks AI',
  cerebras: 'Cerebras',
  deepinfra: 'DeepInfra',
  huggingface: 'Hugging Face',
  perplexity: 'Perplexity',
  cohere: 'Cohere',
  github: 'GitHub Copilot',
  'github-copilot': 'GitHub Copilot',
  'amazon-bedrock': 'Amazon Bedrock',
  azure: 'Azure OpenAI',
  vercel: 'Vercel AI Gateway',
  opencode: 'OpenCode Zen',
  'opencode-go': 'OpenCode Go',
};

const listed = new Map<string, string>();
/** The engine's models seen so far: model id, and label, to provider id (for lines that carry only a label). */
const byModel = new Map<string, string>();
const byLabel = new Map<string, string>();

/** Remembers the providers' own names, so custom endpoints read as the user named them everywhere. */
export function learnProviders(providers: ProviderInfo[]): void {
  for (const provider of providers) listed.set(provider.id, provider.name);
}

/** Remembers which provider serves each of the engine's models. */
export function learnAgents(agents: AgentInfo[]): void {
  for (const agent of agents) {
    if (agent.id !== 'opencode') continue;
    for (const model of agent.models) {
      const provider = model.provider ?? prefixOf(model.id);
      if (!provider) continue;
      byModel.set(model.id, provider);
      byLabel.set(model.label, provider);
    }
  }
}

/** A provider's name: its own, a known one, or the id in words ("custom-team-gateway" becomes "Team gateway"). */
export function providerName(id: string): string {
  const name = listed.get(id) ?? known[id];
  if (name) return name;
  const words = id.replace(/^custom-/, '').replace(/[-_]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The engine names models "provider/model". */
const prefixOf = (id: string | null | undefined) => {
  const at = id?.indexOf('/') ?? -1;
  return at > 0 ? id!.slice(0, at) : null;
};

/** Which provider serves one of the engine's models, from its info, its id or its label. Null when unknown. */
export function providerOf(model: { id?: string | null; label?: string | null; provider?: string } | null | undefined): string | null {
  if (!model) return null;
  return (
    model.provider ??
    (model.id ? (byModel.get(model.id) ?? prefixOf(model.id)) : null) ??
    (model.label ? (byLabel.get(model.label) ?? null) : null)
  );
}

/** The provider of a model in the engine's list (`ModelInfo.provider`, else its id's prefix). */
export const providerOfInfo = (model: ModelInfo) => model.provider ?? prefixOf(model.id);
