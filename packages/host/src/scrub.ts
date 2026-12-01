/**
 * Stored key values taken out of what a dashboard, a step or a script gives back: each value becomes its label
 * (`[NAME]`). Which values to scrub is the caller's (the orchestrator's `createSecrets`).
 */

/** Values to replace, longest first, with what replaces each. */
export type Secrets = ReadonlyArray<{ value: string; label: string }>;

export const NO_SECRETS: Secrets = [];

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
