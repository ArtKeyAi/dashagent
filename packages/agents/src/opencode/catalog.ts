import type { ModelInfo, Tiers } from '@dashagent/types';
import { CatalogModel, DefaultModel, ModelList, ProviderList } from './protocol';

/** Active providers and their models, from `GET /api/provider`, `/api/model` and `/api/model/default`. */

export function activeProviders(answer: unknown): string[] {
  const parsed = ProviderList.safeParse(answer);
  return parsed.success ? parsed.data.data.map((provider) => provider.id) : [];
}

export function defaultModelId(answer: unknown): string | null {
  const parsed = DefaultModel.safeParse(answer);
  const model = parsed.success ? parsed.data.data : null;
  const id = model?.modelID ?? model?.id;
  return model && id ? `${model.providerID}/${id}` : null;
}

/** Our model ids are `provider/model`; the model part may itself contain slashes (OpenRouter). */
export function splitModelId(id: string): { providerID: string; id: string } | null {
  const slash = id.indexOf('/');
  if (slash <= 0 || slash === id.length - 1) return null;
  return { providerID: id.slice(0, slash), id: id.slice(slash + 1) };
}

// `defaultTiers` sees only ModelInfo, so the free and default markers travel in the description.
const FREE = 'Free';
const DEFAULT_NOTE = 'your OpenCode default';

function describe(model: CatalogModel, isDefault: boolean): string {
  const cost = model.cost?.[0];
  const price = !cost ? 'Price unknown' : cost.input === 0 && cost.output === 0 ? FREE : `$${cost.input} / $${cost.output} per million tokens`;
  return isDefault ? `${price} · ${DEFAULT_NOTE}` : price;
}

/** Tool-capable, enabled models from the active providers. */
export function toModels(answer: unknown, providers: string[], defaultId: string | null): ModelInfo[] {
  const parsed = ModelList.safeParse(answer);
  if (!parsed.success) return [];
  const models: ModelInfo[] = [];
  for (const item of parsed.data.data) {
    const model = CatalogModel.safeParse(item);
    if (!model.success) continue;
    const { providerID, enabled, status, capabilities, name } = model.data;
    if (!providers.includes(providerID) || enabled === false || status === 'deprecated' || capabilities?.tools === false) continue;
    const id = `${providerID}/${model.data.modelID ?? model.data.id}`;
    models.push({ id, label: name ? `${name} (${providerID})` : id, description: describe(model.data, id === defaultId) });
  }
  return models;
}

const isFree = (model: ModelInfo) => model.description?.startsWith(FREE) ?? false;
const isDefault = (model: ModelInfo) => model.description?.includes(DEFAULT_NOTE) ?? false;
const inputPrice = (model: ModelInfo) => Number(/^\$([\d.]+)/.exec(model.description ?? '')?.[1] ?? Infinity);
const FAST_NAME = /flash|mini|lite|fast|haiku|nano|small|lightning/i;
// OpenRouter's free models are rate-limited, so they come last.
const PROVIDER_ORDER = ['opencode-go', 'opencode', 'github-copilot', 'zai', 'openai', 'openrouter'];
const providerRank = (model: ModelInfo) => {
  const rank = PROVIDER_ORDER.indexOf(model.id.split('/')[0] ?? '');
  return rank === -1 ? PROVIDER_ORDER.length - 1 : rank;
};

/**
 * Fast is a free model (else the cheapest), preferring speed-named ones; standard and strong are the
 * user's OpenCode default when there is one. Null when there's no model to pick from.
 */
export function defaultTiers(models: ModelInfo[]): Tiers | null {
  if (models.length === 0) return null;
  const byFastness = (a: ModelInfo, b: ModelInfo) =>
    Number(!FAST_NAME.test(a.id)) - Number(!FAST_NAME.test(b.id)) || providerRank(a) - providerRank(b);
  const free = models.filter(isFree).sort(byFastness);
  const priced = models.filter((model) => Number.isFinite(inputPrice(model))).sort((a, b) => inputPrice(a) - inputPrice(b) || byFastness(a, b));
  const fast = free[0] ?? priced[0];
  if (!fast) return null;
  const preferred = models.find(isDefault)?.id ?? fast.id;
  return { strong: preferred, standard: preferred, fast: fast.id };
}
