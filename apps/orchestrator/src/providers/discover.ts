import { z } from 'zod';

/** "Find models": `GET <baseUrl>/models` on an OpenAI-compatible server (Ollama, LM Studio, vLLM, a hosted API). */

export const DISCOVER_TIMEOUT_MS = 5_000;

const ModelsAnswer = z.object({
  data: z.array(z.object({ id: z.string().min(1), name: z.string().min(1).optional().catch(undefined) })),
});

export interface DiscoverOptions {
  baseUrl: string;
  /** Sent as `Authorization: Bearer`, when the provider has one. */
  key: string | null;
  /** The provider's name for errors ("Ollama"); null for an address the user is still typing. */
  name: string | null;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export type DiscoveredModel = { id: string; name: string | null };

/** The models the server lists, by id, in its order. Throws a plain error naming the provider and its address. */
export async function discoverModels({ baseUrl, key, name, fetch: fetchImpl = fetch, timeoutMs = DISCOVER_TIMEOUT_MS }: DiscoverOptions): Promise<DiscoveredModel[]> {
  const url = `${baseUrl.replace(/\/+$/, '')}/models`;
  const origin = new URL(baseUrl).origin;
  const who = name ?? origin;
  let response: Response;
  try {
    response = await fetchImpl(url, { headers: key ? { authorization: `Bearer ${key}` } : {}, signal: AbortSignal.timeout(timeoutMs) });
  } catch {
    throw new Error(name ? `Couldn't reach ${name} at ${origin}. Is it running?` : `Couldn't reach ${origin}. Check the address, and that the server is running.`);
  }
  if (response.status === 401 || response.status === 403) {
    throw new Error(key ? `${who} refused the key (${response.status}). Check that it's the right one.` : `${who} needs a key (${response.status}). Add one and try again.`);
  }
  if (response.status === 404) throw new Error(`${who} has no model list at ${url} (404). Check the address: it usually ends in /v1.`);
  if (!response.ok) throw new Error(`${who} answered ${response.status} when asked for its models.`);
  let parsed: z.infer<typeof ModelsAnswer>;
  try {
    parsed = ModelsAnswer.parse(await response.json());
  } catch {
    throw new Error(`${who} didn't answer with a model list. Check the address: it usually ends in /v1.`);
  }
  const seen = new Set<string>();
  return parsed.data.flatMap((model) => {
    if (seen.has(model.id)) return [];
    seen.add(model.id);
    return [{ id: model.id, name: model.name ?? null }];
  });
}
