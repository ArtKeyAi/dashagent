import type { BoundValue, McpInstallOption, McpTransport, McpVariable } from '@dashagent/types';

/**
 * Filling a registry option's variables. Every `{name}` in the option's args, env values, header values or URL is a
 * variable. An env or header value can take a stored key: on its own (`{key}`), or inside a larger value through a
 * template (`Bearer {key}`). Args and the URL only take plain text. Env and header entries left empty are dropped.
 */

export type Binding =
  | { kind: 'key'; keyName: string }
  | { kind: 'newKey'; keyName: string; value: string }
  | { kind: 'value'; value: string };

const PLACEHOLDER = /\{([\w.-]+)\}/g;

export function placeholders(text: string): string[] {
  return [...text.matchAll(PLACEHOLDER)].map((match) => match[1]!);
}

/** A variable can take a key only when it appears in env or header values, never in args or the URL. */
export function canUseKey(option: McpInstallOption, name: string): boolean {
  const { transport } = option;
  const plain = transport.type === 'stdio' ? transport.args : [transport.url];
  return !plain.some((text) => placeholders(text).includes(name));
}

/** The first binding to offer: a matching stored key, a new key for secrets, else the default value. */
export function initialBinding(variable: McpVariable, keyable: boolean, keyNames: string[]): Binding {
  if (keyable && variable.secret) {
    const suggested = suggestKeyName(variable.name);
    if (keyNames.includes(suggested)) return { kind: 'key', keyName: suggested };
    return { kind: 'newKey', keyName: suggested, value: '' };
  }
  return { kind: 'value', value: variable.default ?? '' };
}

/** A key name from a variable name: `github_token` becomes `GITHUB_TOKEN`. */
export function suggestKeyName(name: string): string {
  const upper = name.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return (/^[A-Z]/.test(upper) ? upper : `KEY_${upper}`).slice(0, 64);
}

/** The short name agents see, from a registry name: `io.github.github/github-mcp-server` becomes `github-mcp-server`. */
export function suggestServerName(registryName: string): string {
  const last = registryName.split('/').at(-1) ?? registryName;
  const slug = last.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[-_]+|-+$/g, '');
  return (slug || 'server').slice(0, 64);
}

export function isEmpty(binding: Binding | undefined): boolean {
  if (!binding) return true;
  if (binding.kind === 'value') return binding.value === '';
  if (binding.kind === 'key') return binding.keyName === '';
  return binding.keyName === '' || binding.value === '';
}

/** Fills the option's transport. Throws with a sentence for the user if a value can't hold the keys bound to it. */
export function bindOption(option: McpInstallOption, bindings: Record<string, Binding>): McpTransport {
  // Plain values go in as text; an unset variable (an optional key left empty) becomes nothing.
  const fill = (text: string) =>
    text.replace(PLACEHOLDER, (whole, name: string) => {
      const binding = bindings[name];
      if (binding?.kind === 'value') return binding.value;
      return isEmpty(binding) ? '' : whole;
    });

  const bindEntries = (values: Record<string, BoundValue>, what: string): Record<string, BoundValue> => {
    const out: Record<string, BoundValue> = {};
    for (const [entry, bound] of Object.entries(values)) {
      if ('key' in bound) {
        out[entry] = bound;
        continue;
      }
      const names = placeholders(bound.value);
      if (names.length === 0) {
        out[entry] = bound;
        continue;
      }
      // Left empty: every variable in it is unset. Drop the entry rather than pass an empty value.
      if (names.every((name) => isEmpty(bindings[name]))) continue;
      const keyed = [...new Set(names.filter((name) => bindings[name]?.kind !== 'value' && !isEmpty(bindings[name])))];
      if (keyed.length > 1) throw new Error(`The ${what} ${entry} can hold only one stored key.`);
      const filled = fill(bound.value);
      if (keyed.length === 0) {
        out[entry] = { value: filled };
        continue;
      }
      const binding = bindings[keyed[0]!] as Extract<Binding, { keyName: string }>;
      const template = filled.replaceAll(`{${keyed[0]}}`, '{key}');
      out[entry] = template === '{key}' ? { key: binding.keyName } : { key: binding.keyName, template };
    }
    return out;
  };

  const { transport } = option;
  if (transport.type === 'stdio') {
    return { ...transport, args: transport.args.map(fill), env: bindEntries(transport.env, 'environment variable') };
  }
  return { ...transport, url: fill(transport.url), headers: bindEntries(transport.headers, 'header') };
}

/** One line for a server's list row: its command, or its URL. */
export function describeTransport(transport: McpTransport): string {
  if (transport.type === 'http') return transport.url;
  return [transport.command, ...transport.args].map((part) => (/\s/.test(part) ? `"${part}"` : part)).join(' ');
}

/** The key an `mcp.test` error says is missing, so the page can offer to add it. */
export function missingKey(error: string | null): string | null {
  return error?.match(/The key ([A-Z][A-Z0-9_]*) isn't stored/)?.[1] ?? null;
}
