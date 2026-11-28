import { McpTransport, type BoundValue } from '@dashagent/types';
import { asString, isRecord, parseJson } from './files';
import { keyName } from './names';
import { scrubSecrets } from './secrets';

/**
 * MCP entries from a project `.mcp.json` above the imported folder, for the needs the pipeline uses: each can become a
 * shared server in the app. Only the named entries are read, and no value survives: every env and header value
 * becomes a key slot, and a URL's query or a flagged argument is hidden. An entry whose URL or arguments carry a key
 * can't be added as it is (shared servers keep URLs and arguments as plain text), so the user adds it by hand.
 */

export interface SourceMcpEntry {
  name: string;
  /** The `.mcp.json` it came from, as the caller names it. */
  file: string;
  type: 'stdio' | 'http';
  /** The URL without its query, or the command line with flagged arguments hidden. */
  target: string;
  /** Key slots, one per env or header value. */
  slots: string[];
  /** The transport with every value a key slot; null when it must be added by hand. */
  transport: McpTransport | null;
  /** Why it must be added by hand, or null. */
  reason: string | null;
}

const KEY_FLAG = /^--?(api[-_]?key|key|token|secret|password)$/i;
const HIDDEN = '<hidden>';
export const URL_CARRIES_KEY = 'Add by hand: its URL carries a key';
export const ARGS_CARRY_KEY = 'Add by hand: its arguments carry a key';

export function projectMcpEntries(text: string, file: string, names: string[]): SourceMcpEntry[] {
  const value = parseJson(text);
  if (!isRecord(value)) return [];
  const map = isRecord(value.mcpServers) ? value.mcpServers : isRecord(value.mcp_servers) ? value.mcp_servers : value;
  const entries: SourceMcpEntry[] = [];
  for (const name of [...new Set(names)]) {
    const raw = Object.hasOwn(map, name) ? map[name] : undefined;
    if (!isRecord(raw)) continue;
    const entry = asString(raw.command) ? stdioEntry(name, raw, file) : httpEntry(name, raw, file);
    if (entry) entries.push(entry);
  }
  return entries;
}

function looksSecret(text: string): boolean {
  return scrubSecrets(text, 'argument.txt').hits.length > 0;
}

function stdioEntry(name: string, raw: Record<string, unknown>, file: string): SourceMcpEntry {
  const command = asString(raw.command)!;
  const args = Array.isArray(raw.args) ? raw.args.filter((arg): arg is string => typeof arg === 'string') : [];
  const env: Record<string, BoundValue> = {};
  for (const key of Object.keys(isRecord(raw.env) ? raw.env : {})) env[key] = { key: keyName(key) };
  const secretCommand = looksSecret(command);
  let secret = secretCommand;
  const shown = args.map((arg, index) => {
    const inline = /^(--?[A-Za-z][\w-]*)=(.*)$/s.exec(arg);
    if (inline && KEY_FLAG.test(inline[1]!)) {
      secret = true;
      return `${inline[1]}=${HIDDEN}`;
    }
    if ((index > 0 && KEY_FLAG.test(args[index - 1]!)) || looksSecret(arg)) {
      secret = true;
      return HIDDEN;
    }
    return arg;
  });
  const slots = Object.values(env).map((value) => ('key' in value ? value.key : ''));
  const parsed = McpTransport.safeParse({ type: 'stdio', command, args, env });
  return {
    name,
    file,
    type: 'stdio',
    target: [secretCommand ? HIDDEN : command, ...shown].join(' '),
    slots,
    transport: secret || !parsed.success ? null : parsed.data,
    reason: secret ? ARGS_CARRY_KEY : parsed.success ? null : 'Add by hand: its command could not be read',
  };
}

function httpEntry(name: string, raw: Record<string, unknown>, file: string): SourceMcpEntry | null {
  const text = asString(raw.url) ?? asString(raw.serverUrl) ?? asString(raw.httpUrl);
  if (!text) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { name, file, type: 'http', target: HIDDEN, slots: [], transport: null, reason: 'Add by hand: its URL could not be read' };
  }
  // Some servers carry the key in the path: then the path is hidden too.
  const keyInPath = looksSecret(url.pathname);
  const target = `${url.protocol}//${url.host}${keyInPath ? `/${HIDDEN}` : url.pathname}`;
  const secret = keyInPath || url.search !== '' || url.username !== '' || url.password !== '';
  const headers: Record<string, BoundValue> = {};
  // A header's slot carries the server's name: every server has its own Authorization.
  for (const key of Object.keys(isRecord(raw.headers) ? raw.headers : {})) headers[key] = { key: keyName(`${name}_${key}`) };
  const slots = Object.values(headers).map((value) => ('key' in value ? value.key : ''));
  const parsed = McpTransport.safeParse({ type: 'http', url: target, headers });
  return {
    name,
    file,
    type: 'http',
    target,
    slots,
    transport: secret || !parsed.success ? null : parsed.data,
    reason: secret ? URL_CARRIES_KEY : parsed.success ? null : 'Add by hand: its URL could not be read',
  };
}
