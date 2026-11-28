import { McpTransport, type BoundValue } from '@dashagent/types';
import { asString, isRecord, parseJson } from './files';
import { keyName, PLUGIN_VARS } from './names';
import { scrubSecrets } from './secrets';

/**
 * MCP entries from a `.mcp.json`-shaped config (a project's, above the imported folder, or an agent's own, which the
 * orchestrator turns into this shape), for the needs the pipeline uses: each can become a shared server in the app.
 * Only the named entries are read, and no value survives in the entry: every env and header value becomes a key slot,
 * and every value in a URL's query, a key in its path and a key in the arguments become `{{key:SLOT}}` placeholders
 * that the app fills in at launch. Only `mcpEntry` and `projectMcpValues` return values, for the user's click that
 * stores them.
 */

export interface SourceMcpEntry {
  name: string;
  /** The `.mcp.json` it came from, as the caller names it. */
  file: string;
  type: 'stdio' | 'http';
  /** The URL without its query, or the command line with flagged arguments hidden. */
  target: string;
  /** Key slots: one per env or header value, and one per placeholder. */
  slots: string[];
  /** The transport with every value a key slot or a placeholder; null when it must be added by hand. */
  transport: McpTransport | null;
  /** Why it must be added by hand, or null. */
  reason: string | null;
}

/** An entry, and what each of its slots holds in the file (a literal, or a `${NAME}` reference the caller resolves). */
export interface McpEntryValues {
  entry: SourceMcpEntry;
  values: Record<string, string>;
}

const KEY_FLAG = /^--?([\w-]*[-_])?(api[-_]?key|key|token|secret|password)$/i;
const HIDDEN = '<hidden>';
export const URL_CARRIES_PASSWORD = 'Add by hand: its URL carries a password';
export const COMMAND_CARRIES_KEY = 'Add by hand: its command carries a key';

/** The servers map of a `.mcp.json`: `mcpServers`, `mcp_servers`, or the file itself. */
function serversOf(text: string): Record<string, unknown> {
  const value = parseJson(text);
  if (!isRecord(value)) return {};
  return isRecord(value.mcpServers) ? value.mcpServers : isRecord(value.mcp_servers) ? value.mcp_servers : value;
}

export function projectMcpEntries(text: string, file: string, names: string[]): SourceMcpEntry[] {
  const map = serversOf(text);
  return [...new Set(names)].flatMap((name) => {
    const raw = Object.hasOwn(map, name) ? map[name] : undefined;
    const found = isRecord(raw) ? mcpEntry(name, raw, file) : null;
    return found ? [found.entry] : [];
  });
}

/** One entry's values by slot, read on the user's click (`env.importFromSource`); empty when it can't be added. */
export function projectMcpValues(text: string, name: string): Record<string, string> {
  const map = serversOf(text);
  const raw = Object.hasOwn(map, name) ? map[name] : undefined;
  const found = isRecord(raw) ? mcpEntry(name, raw, '') : null;
  return found?.entry.transport ? found.values : {};
}

/** One `.mcp.json`-shaped entry (`command`, `args`, `env`, or `url`, `headers`) and its values by slot; null without either. */
export function mcpEntry(name: string, raw: Record<string, unknown>, file: string): McpEntryValues | null {
  return asString(raw.command) ? stdioEntry(name, raw, file) : httpEntry(name, raw, file);
}

function looksSecret(text: string): boolean {
  return scrubSecrets(text, 'argument.txt').hits.length > 0;
}

/** A value that only names a variable (`${NAME}`, `$NAME`, `{env:NAME}`), other than an agent's own: its name, else null. */
function referenced(value: string): string | null {
  const match = /^(?:\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)|\{env:([A-Za-z_][A-Za-z0-9_]*)\})$/.exec(value.trim());
  const name = match ? (match[1] ?? match[2] ?? match[3]!) : null;
  return name && !PLUGIN_VARS.has(name) ? name : null;
}

/** `<SERVER>_<HINT>`, unless the hint already starts with the server's name (`exaApiKey` on exa is EXA_API_KEY). */
function serverSlot(server: string, hint: string): string {
  const own = keyName(hint);
  const prefix = keyName(server);
  return own === prefix || own.startsWith(`${prefix}_`) ? own : keyName(`${server}_${hint}`);
}

/** Names one entry's slots, in order: a name the entry already uses gets `_2`, `_3`… */
function slotNamer(server: string) {
  const slots: string[] = [];
  const next = (base: string) => {
    let slot = base;
    for (let n = 2; slots.includes(slot); n++) slot = `${base.slice(0, 61)}_${n}`;
    slots.push(slot);
    return slot;
  };
  return {
    slots,
    /** A slot for a value: the variable it references, else `hint` (with the server's name when `prefixed`). */
    name: (value: string, hint: string, prefixed: boolean) => {
      const ref = referenced(value);
      return next(ref ? keyName(ref) : prefixed ? serverSlot(server, hint) : keyName(hint));
    },
  };
}

const placeholder = (slot: string) => `{{key:${slot}}}`;

function stdioEntry(name: string, raw: Record<string, unknown>, file: string): McpEntryValues {
  const command = asString(raw.command)!;
  const args = Array.isArray(raw.args) ? raw.args.filter((arg): arg is string => typeof arg === 'string') : [];
  const namer = slotNamer(name);
  const values: Record<string, string> = {};
  const env: Record<string, BoundValue> = {};
  for (const [variable, value] of Object.entries(isRecord(raw.env) ? raw.env : {})) {
    // An env slot keeps the variable's name, whatever the value references: the server reads it under that name.
    const slot = namer.name('', variable, false);
    env[variable] = { key: slot };
    if (typeof value === 'string' && value !== '') values[slot] = value;
  }
  const secretCommand = looksSecret(command);
  const shown: string[] = [];
  const launched: string[] = [];
  args.forEach((arg, index) => {
    const inline = /^(--?[A-Za-z][\w-]*)=(.*)$/s.exec(arg);
    if (inline && (KEY_FLAG.test(inline[1]!) || referenced(inline[2]!) || looksSecret(arg))) {
      const slot = namer.name(inline[2]!, inline[1]!.replace(/^-+/, ''), true);
      values[slot] = inline[2]!;
      shown.push(`${inline[1]}=${HIDDEN}`);
      launched.push(`${inline[1]}=${placeholder(slot)}`);
      return;
    }
    const flag = index > 0 ? args[index - 1]! : '';
    const afterFlag = KEY_FLAG.test(flag);
    if (afterFlag || referenced(arg) || looksSecret(arg)) {
      const slot = namer.name(arg, afterFlag ? flag.replace(/^-+/, '') : 'key', true);
      values[slot] = arg;
      shown.push(HIDDEN);
      launched.push(placeholder(slot));
      return;
    }
    shown.push(arg);
    launched.push(arg);
  });
  const parsed = McpTransport.safeParse({ type: 'stdio', command, args: launched, env });
  const transport = secretCommand || !parsed.success ? null : parsed.data;
  return {
    entry: {
      name,
      file,
      type: 'stdio',
      target: [secretCommand ? HIDDEN : command, ...shown].join(' '),
      slots: namer.slots,
      transport,
      reason: secretCommand ? COMMAND_CARRIES_KEY : parsed.success ? null : 'Add by hand: its command could not be read',
    },
    values: transport ? values : {},
  };
}

/** A URL part decoded (a query's `+` is a space); the part itself when it isn't valid encoding. */
function decoded(part: string, query: boolean): string {
  try {
    return decodeURIComponent(query ? part.replaceAll('+', ' ') : part);
  } catch {
    return part;
  }
}

function httpEntry(name: string, raw: Record<string, unknown>, file: string): McpEntryValues | null {
  const text = asString(raw.url) ?? asString(raw.serverUrl) ?? asString(raw.httpUrl);
  if (!text) return null;
  const unreadable = (reason: string): McpEntryValues => ({ entry: { name, file, type: 'http', target: HIDDEN, slots: [], transport: null, reason }, values: {} });
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return unreadable('Add by hand: its URL could not be read');
  }
  if (url.username !== '' || url.password !== '') return unreadable(URL_CARRIES_PASSWORD);
  const namer = slotNamer(name);
  const values: Record<string, string> = {};
  const headers: Record<string, BoundValue> = {};
  // A header's slot carries the server's name: every server has its own Authorization.
  for (const [header, value] of Object.entries(isRecord(raw.headers) ? raw.headers : {})) {
    const slot = namer.name('', header, true);
    headers[header] = { key: slot };
    if (typeof value === 'string' && value !== '') values[slot] = value;
  }

  // The template is built from the text as written, so everything but the key keeps its exact spelling.
  const [, beforeQuery = '', query = '', hash = ''] = /^([^?#]*)(\?[^#]*)?(#.*)?$/.exec(text) ?? [];
  const pathStart = beforeQuery.indexOf('/', beforeQuery.indexOf('//') + 2);
  const origin = pathStart === -1 ? beforeQuery : beforeQuery.slice(0, pathStart);
  // Some servers carry the key in the path: that segment becomes a placeholder, and the review hides the path.
  let keyInPath = false;
  const path = (pathStart === -1 ? '' : beforeQuery.slice(pathStart))
    .split('/')
    .map((segment) => {
      const value = decoded(segment, false);
      if (!segment || !(referenced(value) || looksSecret(value))) return segment;
      keyInPath = true;
      const slot = namer.name(value, 'key', true);
      values[slot] = value;
      return placeholder(slot);
    })
    .join('/');
  const params = query
    .slice(1)
    .split('&')
    .map((pair) => {
      // Every query value is a key slot, as a URL with a query was a key in round 1: a guess could leave one in settings.
      const eq = pair.indexOf('=');
      const param = eq === -1 ? 'key' : decoded(pair.slice(0, eq), true);
      const value = decoded(eq === -1 ? pair : pair.slice(eq + 1), true);
      if (!value) return pair;
      const slot = namer.name(value, param, true);
      values[slot] = value;
      return eq === -1 ? placeholder(slot) : `${pair.slice(0, eq)}=${placeholder(slot)}`;
    });
  const template = `${origin}${path}${query ? `?${params.join('&')}` : ''}${hash}`;
  const target = `${url.protocol}//${url.host}${keyInPath ? `/${HIDDEN}` : url.pathname}`;
  const parsed = McpTransport.safeParse({ type: 'http', url: template, headers });
  return {
    entry: { name, file, type: 'http', target, slots: namer.slots, transport: parsed.success ? parsed.data : null, reason: parsed.success ? null : 'Add by hand: its URL could not be read' },
    values: parsed.success ? values : {},
  };
}
