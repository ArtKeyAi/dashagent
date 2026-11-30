import { z } from 'zod';
import { ModelInfo, Tier } from './agents';
import { KeyName } from './environment';
import type { Contract } from './rpc';

/**
 * M6f: model providers. The app runs them through its own private OpenCode (agent `opencode`, "the engine"), which
 * never shows by that name: the user sees providers. Three kinds:
 * - `local`: a model server on this computer (Ollama, LM Studio), OpenAI-compatible, no key; listed first;
 * - `preset`: a provider the engine knows (OpenCode Go, OpenRouter, OpenAI, Anthropic, Google Gemini…), connected with
 *   a stored key;
 * - `custom`: any OpenAI-compatible endpoint the user adds: a base URL, an optional key and its models.
 */
export const ProviderKind = z.enum(['local', 'preset', 'custom']);
export type ProviderKind = z.infer<typeof ProviderKind>;

/** A provider's id: a preset's or local server's own ("openrouter", "ollama"), or "custom-<slug>". */
export const ProviderId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
export type ProviderId = z.infer<typeof ProviderId>;

/**
 * A model of a local or custom provider, as the user lists it. `strength` lets automatic picks use it (the user's
 * call: its price and strength are unknown otherwise); null: it runs only where the user picks it.
 */
export const EndpointModel = z.object({
  id: z.string().min(1).max(200),
  /** Its name in the UI; absent: the id. */
  name: z.string().min(1).max(100).optional(),
  strength: Tier.nullable(),
});
export type EndpointModel = z.infer<typeof EndpointModel>;

export const ProviderInfo = z.object({
  id: ProviderId,
  name: z.string(),
  kind: ProviderKind,
  /** One plain line on what it is ("Models on this computer", "Many providers behind one key"). */
  description: z.string().nullable(),
  /** A local or custom provider's OpenAI-compatible base URL (".../v1"); null for a preset. */
  baseUrl: z.string().nullable(),
  /** False for a local server, and a custom one the user added without a key. */
  needsKey: z.boolean(),
  /** Where the user gets a key (https), for presets. */
  keyUrl: z.string().nullable(),
  /** The stored key it uses, when it has one. */
  keyName: KeyName.nullable(),
  connected: z.boolean(),
  /** What it serves now, as routing sees them (`ModelInfo.provider` is this id). Empty while not connected. */
  models: z.array(ModelInfo),
  /** A local or custom provider's own list, with the strengths the user gave. Empty for presets. */
  endpointModels: z.array(EndpointModel),
  /** Why it couldn't be reached or listed, in plain words; null when fine. */
  error: z.string().nullable(),
});
export type ProviderInfo = z.infer<typeof ProviderInfo>;

/** The engine every provider runs on: Dashagent's private OpenCode, downloaded on the first connect. */
export const ProviderEngine = z.object({
  installed: z.boolean(),
  /** Why the last download or start failed; null when fine. Download progress comes as `agents.download` (`opencode`). */
  error: z.string().nullable(),
});
export type ProviderEngine = z.infer<typeof ProviderEngine>;

export const ProvidersState = z.object({
  engine: ProviderEngine,
  /** Local servers first, then presets (connected ones first), then custom providers. */
  providers: z.array(ProviderInfo),
});
export type ProvidersState = z.infer<typeof ProvidersState>;

/** What `providers.save` writes: a local server's settings, or a custom provider (new when `id` is absent). */
export const EndpointProviderInput = z.object({
  id: ProviderId.optional(),
  name: z.string().trim().min(1).max(60),
  baseUrl: z.url({ protocol: /^https?$/ }),
  keyName: KeyName.nullable(),
  models: z.array(EndpointModel).max(200),
});
export type EndpointProviderInput = z.infer<typeof EndpointProviderInput>;

const provider = z.object({ providerId: ProviderId });

export const providersApi = {
  'providers.list': { params: z.object({}), result: ProvidersState },
  /** Connects a preset with a stored key, or disconnects it (null). Downloads the engine first when it's missing. */
  'providers.connect': { params: z.object({ providerId: ProviderId, keyName: KeyName.nullable() }), result: ProvidersState },
  /** Saves a local server (its URL and model strengths) or a custom provider, and connects it. */
  'providers.save': { params: z.object({ provider: EndpointProviderInput }), result: ProvidersState },
  /** Disconnects a preset or local server, or deletes a custom provider. Its stored key stays in Keys. */
  'providers.remove': { params: provider, result: ProvidersState },
  /** Lists the models an OpenAI-compatible endpoint serves (`GET <baseUrl>/models`), for the provider form. */
  'providers.discover': {
    params: z.object({ baseUrl: z.url({ protocol: /^https?$/ }), keyName: KeyName.nullable() }),
    result: z.object({ models: z.array(z.object({ id: z.string(), name: z.string().nullable() })) }),
  },
} satisfies Contract;

export const ProvidersChanged = ProvidersState;
