import type { ServiceContext } from '../context';
import { readSetup } from '../pipelines/setup';

/**
 * Keeps key values out of everything a dashboard frame receives (M5 review). Steps, tasks and scripts get the
 * pipeline's keys as environment variables, and a dashboard may write and run any script, so a value can reach a step's
 * summary, its stream, a file or the chat. Every `dashboards.call` result and every frame event is scrubbed: each stored
 * key's value (8 characters or more) becomes `[NAME]`. An encoded or split copy still gets through (an accepted risk).
 */

/** Values to replace, longest first, with what replaces each. */
export type Secrets = ReadonlyArray<{ value: string; label: string }>;

export const NO_SECRETS: Secrets = [];
const MIN_LENGTH = 8;
/** Key changes send no event, so the values are read again after this long. */
const TTL_MS = 30_000;

function scrubText(text: string, secrets: Secrets): string {
  let out = text;
  for (const { value, label } of secrets) if (out.includes(value)) out = out.split(value).join(label);
  return out;
}

/** The value with every secret replaced, walking strings, arrays and plain objects (keys included). Untouched without secrets. */
export function scrub<T>(value: T, secrets: Secrets): T {
  if (secrets.length === 0) return value;
  const walk = (item: unknown): unknown => {
    if (typeof item === 'string') return scrubText(item, secrets);
    if (Array.isArray(item)) return item.map(walk);
    if (item && typeof item === 'object') return Object.fromEntries(Object.entries(item).map(([key, entry]) => [scrubText(key, secrets), walk(entry)]));
    return item;
  };
  return walk(value) as T;
}

/**
 * The stored keys' values, cached for the whole app. Each pipeline's secrets name a value by the declared key it's bound
 * to (`[SEO_API_KEY]`), else by its stored name. Every stored key is scrubbed, not only the pipeline's own: an agent may
 * also hold its provider's key in its environment.
 */
export function createSecrets(context: ServiceContext, now: () => number = Date.now) {
  let cache: { at: number; values: Promise<Map<string, string>> } | null = null;

  function stored(): Promise<Map<string, string>> {
    if (!cache || now() - cache.at > TTL_MS) {
      const names = context.settings.get().keys.map((key) => key.name);
      const values = Promise.all(names.map(async (name) => [name, await context.keychain.get(name).catch(() => null)] as const)).then(
        (entries) => new Map(entries.filter((entry): entry is readonly [string, string] => typeof entry[1] === 'string' && entry[1].length >= MIN_LENGTH)),
      );
      cache = { at: now(), values };
      values.catch(() => {
        cache = null;
      });
    }
    return cache.values;
  }

  return {
    async forPipeline(pipelineId: string): Promise<Secrets> {
      const values = await stored().catch(() => new Map<string, string>());
      if (values.size === 0) return NO_SECRETS;
      const declared = new Map<string, string>();
      for (const [name, bound] of Object.entries(readSetup(context.dataDir, pipelineId).keys)) if (bound) declared.set(bound, name);
      return [...values]
        .map(([name, value]) => ({ value, label: `[${declared.get(name) ?? name}]` }))
        .sort((a, b) => b.value.length - a.value.length);
    },
    /** Setup or keys may have changed: read the values again next time. */
    invalidate(): void {
      cache = null;
    },
  };
}

export type SecretsCache = ReturnType<typeof createSecrets>;
