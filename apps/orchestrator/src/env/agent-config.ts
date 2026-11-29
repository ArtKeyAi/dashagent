import { lstatSync, readdirSync, readFileSync, realpathSync, statSync, type Dirent, type Stats } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, relative, resolve, sep } from 'node:path';
import { keyName, mcpEntry, parseJson } from '@dashagent/importer';
import type { ConfigAgent, McpTransport } from '@dashagent/types';
import { parse as parseToml } from 'smol-toml';
import { placeholderKeys, transportKeys } from './mcp-test';
import { isInside } from './source-values';

/**
 * MCP servers in the agents' own config (Connect, round 2), read on the user's click only: Claude Code's
 * `~/.claude.json` (user and project scopes) and its installed plugins' MCP files, Codex's `config.toml`, OpenCode's
 * `opencode.json(c)` and Antigravity's `mcp_config.json` and `settings.json`. Each entry is normalized the way a project
 * `.mcp.json` is (`mcpEntry`): values become key slots or `{{key:NAME}}` placeholders, and `secrets` holds what each
 * slot reads. Secrets stay in memory for the caller, which sends them straight to the keychain: never to a log, a
 * result or a file. Sign-in and token files (`.credentials.json`, `auth.json`, `oauth*`), anything under `~/.claude/`
 * but its plugins, and keychains are never opened (AGENTS.md).
 */

export interface AgentServer {
  agent: ConfigAgent;
  /** Where it was read, with ~ for the home folder. */
  file: string;
  /** Its name in that config. */
  name: string;
  type: 'stdio' | 'http';
  /** The URL without its query, or the command line with keys hidden. */
  target: string;
  /** With every value a key slot or a placeholder. */
  transport: McpTransport;
  slots: string[];
  /** What each slot holds, with `${NAME}` references read from the environment. Slots without a value are left out. */
  secrets: Record<string, string>;
  /** An HTTP server Dashagent could sign in to itself: the transport it signs in with, if the server offers sign-in. */
  signIn: HttpTransport | null;
}

type HttpTransport = Extract<McpTransport, { type: 'http' }>;

/** The file-system calls the readers make (a seam for tests). Every file read goes through `readFile`. */
export interface AgentFs {
  lstat(path: string): Stats | undefined;
  stat(path: string): Stats | undefined;
  realpath(path: string): string;
  readdir(path: string): Dirent[];
  readFile(path: string): string;
}

const nodeFs: AgentFs = {
  lstat: (path) => lstatSync(path, { throwIfNoEntry: false }),
  stat: (path) => statSync(path, { throwIfNoEntry: false }),
  realpath: (path) => realpathSync.native(path),
  readdir: (path) => readdirSync(path, { withFileTypes: true }),
  readFile: (path) => readFileSync(path, 'utf8'),
};

export interface ReadOptions {
  /** Where `${NAME}` and `{env:NAME}` references are read from. */
  env?: NodeJS.ProcessEnv;
  fs?: AgentFs;
}

/** `~/.claude.json` keeps every project's history, so it can be large. */
const MAX_FILE = 32 * 1024 * 1024;
const MAX_VALUE = 4096;
/** Folders listed per level of the plugin cache. */
const MAX_DIRS = 200;
/** Sign-in and token files: never opened, wherever they are. */
const SIGN_IN_FILE = /^(\.credentials\.json|auth\.json|oauth.*)$/i;
const PLUGIN_ROOT = '${CLAUDE_PLUGIN_ROOT}';

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const asString = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value : null);

/**
 * The home folder whose agent config Connect reads: the user's, or `DASHAGENT_AGENT_HOME` in a test instance
 * (`DASHAGENT_TEST_INSTANCE=1`), which never reads the real one (null without it).
 */
export function agentHome(env: NodeJS.ProcessEnv = process.env): string | null {
  if (env['DASHAGENT_TEST_INSTANCE'] === '1') return env['DASHAGENT_AGENT_HOME'] || null;
  return homedir();
}

/** One server as its agent wrote it, turned into `.mcp.json` shape. */
interface Found {
  agent: ConfigAgent;
  file: string;
  name: string;
  raw: Record<string, unknown>;
  /** Codex: the variable holding its bearer token. */
  bearerEnv?: string;
}

interface Reader {
  home: string;
  fs: AgentFs;
}

/** True when a file may be opened: never a sign-in or token file, nor anything under `~/.claude/` but its plugins. */
function mayOpen(path: string, home: string): boolean {
  const claude = join(home, '.claude');
  return !SIGN_IN_FILE.test(basename(path)) && (!isInside(path, claude) || isInside(path, join(claude, 'plugins')));
}

/** A config file's text, or null. A link is followed only to a file that may be opened too. */
function readConfig(path: string, { home, fs }: Reader): string | null {
  if (!mayOpen(path, home)) return null;
  try {
    const info = fs.lstat(path);
    if (!info) return null;
    const real = info.isSymbolicLink() ? fs.realpath(path) : path;
    if (real !== path && !mayOpen(real, home)) return null;
    const target = real !== path ? fs.stat(real) : info;
    if (!target?.isFile() || target.size > MAX_FILE) return null;
    return fs.readFile(real);
  } catch {
    return null;
  }
}

/** A JSON or JSONC file, or null. Parse errors are swallowed: they can quote the file. */
function readJson(path: string, reader: Reader): unknown {
  const text = readConfig(path, reader);
  return text === null ? null : parseJson(text);
}

/** The servers map of an MCP file or object: `mcpServers`, or the object itself. */
const serversMap = (value: unknown): Record<string, unknown> => (isRecord(value) ? (isRecord(value.mcpServers) ? value.mcpServers : value) : {});

function entries(agent: ConfigAgent, file: string, map: unknown, shape: (raw: Record<string, unknown>) => Record<string, unknown> = (raw) => raw): Found[] {
  return Object.entries(isRecord(map) ? map : {}).flatMap(([name, raw]) => (isRecord(raw) ? [{ agent, file, name, raw: shape(raw) }] : []));
}

/** Folders in a folder, by name (links left out), at most `MAX_DIRS`. */
function folders(path: string, { fs }: Reader): string[] {
  try {
    return fs
      .readdir(path)
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()
      .slice(0, MAX_DIRS)
      .map((name) => join(path, name));
  } catch {
    return [];
  }
}

/**
 * Installed plugins: `~/.claude/plugins/cache/<marketplace>/<plugin>/<version>/`. The cache keeps old versions, so
 * each plugin's most recently written version is the one read (by name when two tie).
 */
function pluginFolders(reader: Reader): string[] {
  const cache = join(reader.home, '.claude', 'plugins', 'cache');
  return folders(cache, reader).flatMap((market) =>
    folders(market, reader).flatMap((plugin) => {
      const versions = folders(plugin, reader).map((path) => ({ path, at: reader.fs.lstat(path)?.mtimeMs ?? 0 }));
      versions.sort((a, b) => b.at - a.at || b.path.localeCompare(a.path));
      return versions[0] ? [versions[0].path] : [];
    }),
  );
}

/** `${CLAUDE_PLUGIN_ROOT}` in every string, as Claude Code fills it. */
function withRoot(value: unknown, root: string): unknown {
  if (typeof value === 'string') return value.replaceAll(PLUGIN_ROOT, root);
  if (Array.isArray(value)) return value.map((item) => withRoot(item, root));
  if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, withRoot(item, root)]));
  return value;
}

/** A plugin's servers: its `.mcp.json`, and its manifest's `mcpServers` (a file inside the plugin, a list of them, or inline). */
function pluginServers(root: string, reader: Reader): Found[] {
  const manifestFile = join(root, '.claude-plugin', 'plugin.json');
  const manifest = readJson(manifestFile, reader);
  const declared = isRecord(manifest) ? manifest.mcpServers : undefined;
  const files = [join(root, '.mcp.json')];
  const inline: unknown[] = [];
  for (const item of Array.isArray(declared) ? declared : declared === undefined ? [] : [declared]) {
    if (typeof item === 'string') {
      const path = resolve(root, item.replaceAll(PLUGIN_ROOT, root));
      if (isInside(path, root) && !files.includes(path)) files.push(path);
    } else if (isRecord(item)) {
      inline.push(item);
    }
  }
  const shape = (raw: Record<string, unknown>) => withRoot(raw, root) as Record<string, unknown>;
  return [
    ...files.flatMap((file) => entries('claude', file, serversMap(readJson(file, reader)), shape)),
    ...inline.flatMap((map) => entries('claude', manifestFile, serversMap(map), shape)),
  ];
}

function claudeServers(reader: Reader): Found[] {
  const file = join(reader.home, '.claude.json');
  const config = readJson(file, reader);
  const projects = isRecord(config) && isRecord(config.projects) ? Object.values(config.projects) : [];
  return [
    ...entries('claude', file, isRecord(config) ? config.mcpServers : undefined),
    ...projects.flatMap((project) => entries('claude', file, isRecord(project) ? project.mcpServers : undefined)),
    ...pluginFolders(reader).flatMap((root) => pluginServers(root, reader)),
  ];
}

/** Codex: `[mcp_servers.<name>]` with `command`, `args`, `env`, or `url`, `http_headers` and `bearer_token_env_var`. */
function codexServers(reader: Reader): Found[] {
  const file = join(reader.home, '.codex', 'config.toml');
  const text = readConfig(file, reader);
  let config: unknown;
  try {
    config = text === null ? null : parseToml(text);
  } catch {
    return [];
  }
  const servers = isRecord(config) ? config.mcp_servers : undefined;
  return Object.entries(isRecord(servers) ? servers : {}).flatMap(([name, raw]): Found[] => {
    if (!isRecord(raw)) return [];
    if (asString(raw.command)) return [{ agent: 'codex', file, name, raw: { command: raw.command, args: raw.args, env: raw.env } }];
    const bearer = asString(raw.bearer_token_env_var);
    return [{ agent: 'codex', file, name, raw: { url: raw.url, headers: raw.http_headers }, ...(bearer ? { bearerEnv: bearer } : {}) }];
  });
}

/** OpenCode: `mcp.<name>` with `type: local` (`command[]`, `environment`) or `type: remote` (`url`, `headers`). */
function openCodeServers(reader: Reader): Found[] {
  return ['opencode.json', 'opencode.jsonc'].flatMap((name) => {
    const file = join(reader.home, '.config', 'opencode', name);
    const config = readJson(file, reader);
    return entries('opencode', file, isRecord(config) ? config.mcp : undefined, (raw) => {
      if (raw.type === 'remote' || (!Array.isArray(raw.command) && typeof raw.command !== 'string')) return { url: raw.url, headers: raw.headers };
      const command = (Array.isArray(raw.command) ? raw.command : [raw.command, ...(Array.isArray(raw.args) ? raw.args : [])]).filter((part): part is string => typeof part === 'string');
      return { command: command[0], args: command.slice(1), env: raw.environment };
    });
  });
}

/** Antigravity: `mcpServers` in `~/.gemini/config/mcp_config.json` and `~/.gemini/antigravity-cli/settings.json`. */
function antigravityServers(reader: Reader): Found[] {
  return [join('config', 'mcp_config.json'), join('antigravity-cli', 'settings.json')].flatMap((path) => {
    const file = join(reader.home, '.gemini', path);
    const config = readJson(file, reader);
    return entries('antigravity', file, isRecord(config) ? config.mcpServers : undefined);
  });
}

const READERS: Record<ConfigAgent, (reader: Reader) => Found[]> = {
  claude: claudeServers,
  codex: codexServers,
  opencode: openCodeServers,
  antigravity: antigravityServers,
};

const REFERENCE = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g;

/**
 * What a value holds once its references are read from the environment (`${NAME}`, `{env:NAME}`, a whole `$NAME`).
 * Null when a reference has no value or can't be read (`{file:…}`, `${NAME:-default}`): a reference is never a value.
 */
function resolveValue(raw: string, env: NodeJS.ProcessEnv): string | null {
  const whole = /^\$([A-Za-z_][A-Za-z0-9_]*)$/.exec(raw.trim());
  let unset = false;
  const value = whole
    ? (env[whole[1]!] ?? '')
    : raw.replace(REFERENCE, (_match, a?: string, b?: string) => {
        const found = env[(a ?? b)!];
        if (!found) unset = true;
        return found ?? '';
      });
  if (unset || value === '' || value.length > MAX_VALUE || value.includes('${') || /\{(env|file):/.test(value)) return null;
  return value;
}

/** The home-relative name of a file, with ~ (`~/.codex/config.toml`). */
function tilde(file: string, home: string): string {
  return isInside(file, home) ? `~/${relative(home, file).split(sep).join('/')}` : file;
}

function toServer(found: Found, home: string, env: NodeJS.ProcessEnv): AgentServer | null {
  const file = tilde(found.file, home);
  const made = mcpEntry(found.name, found.raw, file);
  if (!made?.entry.transport) return null;
  let transport = made.entry.transport;
  const literal = { ...made.values };
  if (found.bearerEnv && transport.type === 'http') {
    // The token itself is the key; the header is built from it at launch.
    const slot = keyName(found.bearerEnv);
    const headers = Object.fromEntries(Object.entries(transport.headers).filter(([header]) => header.toLowerCase() !== 'authorization'));
    transport = { ...transport, headers: { ...headers, Authorization: { key: slot, template: 'Bearer {key}' } } };
    literal[slot] = `\${${found.bearerEnv}}`;
  }
  const slots = transportKeys(transport);
  const secrets: Record<string, string> = {};
  for (const slot of slots) {
    const value = Object.hasOwn(literal, slot) ? resolveValue(literal[slot]!, env) : null;
    if (value !== null) secrets[slot] = value;
  }
  const agentOnly = (slot: string) => !Object.hasOwn(secrets, slot) && REFERENCES.test(literal[slot] ?? '');
  const signIn = signInTransport(transport, agentOnly);
  return { agent: found.agent, file, name: found.name, type: transport.type, target: made.entry.target, transport, slots, secrets, signIn };
}

/** A value that references something to read: `${…}` (`${user_config.api_key}`, `${KEY:-}` too), `{env:…}`, a whole `$NAME`. */
const REFERENCES = /\$\{[^}]*\}|\{env:[^}]*\}|^\s*\$[A-Za-z_][A-Za-z0-9_]*\s*$/;

/**
 * The transport an HTTP server signs in with, or null when a key would remain. A server with no keys signs in as it
 * is. Otherwise the values only its agent can fill (`agentOnly`: a reference this environment can't read, such as a
 * Claude plugin's `${user_config.api_key}`, in a header or the URL's query) are dropped, and with them the query's other
 * keys (`?source=claude_plugin`): the sign-in stands in for what they did. A key left in a header or the URL's path
 * keeps the server as it is, to paste.
 */
function signInTransport(transport: McpTransport, agentOnly: (slot: string) => boolean): HttpTransport | null {
  if (transport.type !== 'http') return null;
  if (transportKeys(transport).length === 0) return transport;
  const headers = Object.entries(transport.headers).filter(([, value]) => !('key' in value && agentOnly(value.key)));
  const [, base = '', query = '', hash = ''] = /^([^?#]*)(\?[^#]*)?(#.*)?$/.exec(transport.url) ?? [];
  const pairs = query.slice(1).split('&').filter(Boolean);
  const dropped = headers.length < Object.keys(transport.headers).length || pairs.some((pair) => placeholderKeys(pair).some(agentOnly));
  if (!dropped) return null;
  const kept = pairs.filter((pair) => placeholderKeys(pair).length === 0);
  const cleaned: HttpTransport = { type: 'http', url: `${base}${kept.length > 0 ? `?${kept.join('&')}` : ''}${hash}`, headers: Object.fromEntries(headers) };
  return transportKeys(cleaned).length === 0 ? cleaned : null;
}

/**
 * The MCP servers in the agents' config under `homeDir` (one agent's, or all four), each once per agent: the first
 * of a name wins (Claude Code's user scope, then its projects, then its plugins). Entries that can't be added as they
 * are (a key in the command, a password in the URL) are left out.
 */
export function readAgentServers(homeDir: string, agent?: ConfigAgent, { env = process.env, fs = nodeFs }: ReadOptions = {}): AgentServer[] {
  const reader: Reader = { home: homeDir, fs };
  const agents = agent ? [agent] : (Object.keys(READERS) as ConfigAgent[]);
  const servers: AgentServer[] = [];
  for (const found of agents.flatMap((name) => READERS[name](reader))) {
    if (servers.some((server) => server.agent === found.agent && server.name === found.name)) continue;
    const server = toServer(found, homeDir, env);
    if (server) servers.push(server);
  }
  return servers;
}

const words = (text: string) => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

/** True when consecutive words spell `want` (`data-for-seo` and `dataforseo` both spell `dataforseo`). */
function spells(list: string[], want: string): boolean {
  for (let start = 0; start < list.length; start++) {
    let joined = '';
    for (let end = start; end < list.length && joined.length < want.length; end++) {
      joined += list[end];
      if (joined === want) return true;
    }
  }
  return false;
}

/**
 * True when a server meets a suite's MCP need: by name (case and `-`/`_` ignored), or by its URL's host or its
 * package naming the need on word boundaries (`mcp.exa.ai` meets `exa`, `npx -y dataforseo-mcp-server` meets
 * `dataforseo`; `search.example.com` doesn't meet `exa`).
 */
export function meetsNeed(server: Pick<AgentServer, 'name' | 'transport'>, need: string): boolean {
  const want = words(need).join('');
  if (!want) return false;
  if (words(server.name).join('') === want) return true;
  const { transport } = server;
  if (transport.type === 'http') {
    const host = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i.exec(transport.url)?.[1] ?? '';
    return spells(words(host.replace(/:\d+$/, '')), want);
  }
  // The command and each package or path argument; a path counts by its last two parts (its folder and file).
  return [transport.command, ...transport.args]
    .filter((arg) => !arg.startsWith('-') && !arg.includes('{{key:'))
    .some((arg) => spells(words(arg.split(/[\\/]/).slice(-2).join('/')), want));
}
