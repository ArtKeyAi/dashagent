import type { EndpointModel, ModelInfo, ModelPrice, Tier, Tiers } from '@dashagent/types';
import type { ProviderEndpoint } from '../adapter';
import { familyFromId, tokens } from '../routing/families';
import { catalogStrengths } from '../routing/strength';
import { CatalogModel, DefaultModel, ModelList, ProviderList } from './protocol';

/** Active providers and their models, from `GET /api/provider`, `/api/model` and `/api/model/default`. */

export function activeProviders(answer: unknown): string[] {
  const parsed = ProviderList.safeParse(answer);
  return parsed.success ? parsed.data.data.map((provider) => provider.id) : [];
}

export function defaultModelId(answer: unknown): string | null {
  const parsed = DefaultModel.safeParse(answer);
  const model = parsed.success ? parsed.data.data : null;
  // The catalog keys models by `id`; a `modelID` can be shared (Copilot's Opus 4.8 and Opus 4.8 Fast).
  const id = model?.id ?? model?.modelID;
  return model && id ? `${model.providerID}/${id}` : null;
}

/** The engine's default model, only when its provider is one the app connected (a shared key also switches on siblings). */
export function connectedDefault(answer: unknown, connected: string[]): string | null {
  const id = defaultModelId(answer);
  return id && connected.includes(splitModelId(id)?.providerID ?? '') ? id : null;
}

/** Our model ids are `provider/model`; the model part may itself contain slashes (OpenRouter). */
export function splitModelId(id: string): { providerID: string; id: string } | null {
  const slash = id.indexOf('/');
  if (slash <= 0 || slash === id.length - 1) return null;
  return { providerID: id.slice(0, slash), id: id.slice(slash + 1) };
}

// `defaultTiers` sees only ModelInfo, so the default marker travels in the description.
const DEFAULT_NOTE = ' · default';

/**
 * How each provider's calls are paid for (M6b decision 11). OpenCode Go and GitHub Copilot are subscriptions, so their
 * list prices are notional (assumed: the user to confirm). Every other preset (OpenRouter, Z.ai, OpenAI…) is
 * pay-per-token; OpenCode Zen lists free models beside its paid ones.
 */
const PLAN_PROVIDERS = new Set(['opencode-go', 'github-copilot']);

const isZero = (model: CatalogModel) => !!model.cost?.length && model.cost.every((cost) => cost.input === 0 && cost.output === 0);
/** OpenRouter's routers (`openrouter/auto`, `openrouter/free`…) list 0/0 but can route to paid models; only `:free` ids are free there. */
const isRouter = (model: CatalogModel) => model.providerID === 'openrouter' && isZero(model) && !model.id.endsWith(':free');

function priceOf(model: CatalogModel): ModelPrice | null {
  const base = model.cost?.[0];
  return base && !isRouter(model) ? { inputPerM: base.input, outputPerM: base.output } : null;
}

function describe(price: ModelPrice | null, free: boolean, isDefault: boolean): string {
  const text = free ? 'Free' : price ? `$${price.inputPerM} / $${price.outputPerM} per million tokens` : 'Price unknown';
  return isDefault ? `${text}${DEFAULT_NOTE}` : text;
}

const TIER_STRENGTH: Record<Tier, number> = { fast: 1, standard: 2, strong: 3 };

/**
 * A local or custom provider's model, as the user listed it. Its price and strength are unknown, so the user's strength
 * is the only one, and `auto` says whether automatic picks may use it. Local models cost nothing; a custom provider's
 * are paid for with its key. Its thinking levels aren't listed: the engine only guesses them for an unknown model.
 */
function endpointModel(model: CatalogModel, endpoint: ProviderEndpoint, listed: EndpointModel): ModelInfo {
  const strength = listed.strength ? TIER_STRENGTH[listed.strength] : undefined;
  const isLocal = endpoint.kind === 'local';
  return {
    id: `${endpoint.id}/${model.id}`,
    label: listed.name ?? model.name ?? model.id,
    description: isLocal ? 'Free, on this computer' : 'Price unknown',
    family: model.family || familyFromId(model.id),
    ...(strength ? { strength } : {}),
    price: null,
    free: isLocal,
    billing: isLocal ? 'free' : 'key',
    provider: endpoint.id,
    auto: strength !== undefined,
  };
}

/**
 * Tool-capable, enabled models of the connected providers, keyed `provider/id` (by `id`: two Copilot models share a
 * `modelID`). A preset's model: `price` is `cost[0]` (later entries are context tiers), `free` when every cost is 0/0
 * (except OpenRouter's routers), billing per provider, `contextTokens` from `limit.context`, `family` from the catalog
 * (else the id), strength from price within the provider and name cues (`catalogStrengths`), and its variants as
 * thinking levels in the engine's order. A local or custom provider's: only the models the user listed
 * (`endpointModel`). Labels never name the provider: `provider` carries it. `presets`: the connected presets' ids;
 * `endpoints`: the local and custom providers, with the models the user listed.
 */
export function toModels(answer: unknown, presets: string[], defaultId: string | null, endpoints: ProviderEndpoint[] = []): ModelInfo[] {
  const parsed = ModelList.safeParse(answer);
  if (!parsed.success) return [];
  const kept: CatalogModel[] = [];
  const own = new Map<CatalogModel, { endpoint: ProviderEndpoint; listed: EndpointModel }>();
  const seen = new Set<string>();
  for (const item of parsed.data.data) {
    const model = CatalogModel.safeParse(item);
    if (!model.success) continue;
    const { providerID, enabled, status, capabilities } = model.data;
    if (enabled === false || status === 'deprecated' || capabilities?.tools === false) continue;
    const endpoint = endpoints.find((candidate) => candidate.id === providerID);
    const listed = endpoint?.models.find((candidate) => candidate.id === model.data.id);
    if (endpoint ? !listed : !presets.includes(providerID)) continue;
    const id = `${providerID}/${model.data.id}`;
    if (seen.has(id)) continue;
    seen.add(id);
    kept.push(model.data);
    if (endpoint && listed) own.set(model.data, { endpoint, listed });
  }
  const catalog = kept.filter((model) => !own.has(model));
  const entries = catalog.map((model) => ({
    provider: model.providerID,
    id: model.id,
    family: model.family || familyFromId(model.id),
    price: priceOf(model),
    free: isZero(model) && !isRouter(model),
    reasoning: !!model.variants?.length,
  }));
  const strengths = catalogStrengths(entries);
  return kept.map((model): ModelInfo => {
    const mine = own.get(model);
    if (mine) return endpointModel(model, mine.endpoint, mine.listed);
    const index = catalog.indexOf(model);
    const entry = entries[index]!;
    const id = `${model.providerID}/${model.id}`;
    const context = model.limit?.context;
    const efforts = (model.variants ?? []).map((variant) => variant.id);
    return {
      id,
      label: model.name || model.id,
      description: describe(entry.price, entry.free, id === defaultId),
      family: entry.family,
      strength: strengths[index],
      price: entry.price,
      free: entry.free,
      billing: entry.free ? 'free' : PLAN_PROVIDERS.has(model.providerID) ? 'plan' : 'key',
      ...(context && context > 0 ? { contextTokens: Math.round(context) } : {}),
      provider: model.providerID,
      ...(efforts.length ? { efforts } : {}),
    };
  });
}

const isDefault = (model: ModelInfo) => model.description?.endsWith(DEFAULT_NOTE) ?? false;
const inputPrice = (model: ModelInfo) => (model.free ? Infinity : (model.price?.inputPerM ?? Infinity));
// Whole words, so "gemini" isn't read as "mini".
const FAST_WORDS = new Set(['flash', 'mini', 'lite', 'fast', 'haiku', 'nano', 'small', 'lightning']);
const fastNamed = (model: ModelInfo) => tokens(model.id).some((word) => FAST_WORDS.has(word));
// OpenRouter's free models are rate-limited, so they come last.
const PROVIDER_ORDER = ['opencode-go', 'opencode', 'github-copilot', 'zai', 'openai', 'openrouter'];
const providerRank = (model: ModelInfo) => {
  const rank = PROVIDER_ORDER.indexOf(model.provider ?? model.id.split('/')[0] ?? '');
  return rank === -1 ? PROVIDER_ORDER.length - 1 : rank;
};

/**
 * Fast is a free model (else the cheapest), preferring speed-named ones; standard and strong are the engine's default
 * when there is one. A model only the user's pick may run (`auto: false`) is never a tier. Null when there's no model
 * to pick from.
 */
export function defaultTiers(all: ModelInfo[]): Tiers | null {
  const models = all.filter((model) => model.auto !== false);
  if (models.length === 0) return null;
  const byFastness = (a: ModelInfo, b: ModelInfo) => Number(!fastNamed(a)) - Number(!fastNamed(b)) || providerRank(a) - providerRank(b);
  const free = models.filter((model) => model.free).sort(byFastness);
  const priced = models.filter((model) => Number.isFinite(inputPrice(model))).sort((a, b) => inputPrice(a) - inputPrice(b) || byFastness(a, b));
  const fast = free[0] ?? priced[0];
  if (!fast) return null;
  const preferred = models.find(isDefault)?.id ?? fast.id;
  return { strong: preferred, standard: preferred, fast: fast.id };
}
