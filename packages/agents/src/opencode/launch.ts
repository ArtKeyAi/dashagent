import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { AgentSource } from '@dashagent/types';
import type { McpLaunch } from '../adapter';
import { childEnv } from '../process';

/** How each OpenCode launch profile is built (M2 spike, `docs/milestones/m2/opencode.md`). */

/** Our own server, never the user's background service: stdio keeps it tied to us, port 0 avoids theirs. */
export const SERVER_ARGS = ['serve', '--hostname', '127.0.0.1', '--stdio', '--port', '0'];

/** Provider name, as the app stores it, to the variable OpenCode reads its key from. */
export const PROVIDER_KEY_ENV: Record<string, string> = {
  openrouter: 'OPENROUTER_API_KEY',
  zai: 'ZHIPU_API_KEY',
  openai: 'OPENAI_API_KEY',
};

export function providerKeyEnv(keys: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [provider, value] of Object.entries(keys)) {
    const name = PROVIDER_KEY_ENV[provider];
    if (name && value) env[name] = value;
  }
  return env;
}

/** App-owned folders per profile, kept short for Windows paths. */
export function profileDirs(dataDir: string, source: AgentSource) {
  const root = join(dataDir, 'opencode', source === 'user' ? 'u' : 'p');
  return {
    root,
    xdgConfig: join(root, 'xdg'),
    home: join(root, 'home'),
    data: join(root, 'data'),
    state: join(root, 'state'),
    cache: join(root, 'cache'),
    programData: join(root, 'pd'),
    runs: join(root, 'run'),
  };
}

/**
 * The variables that make a profile. The user profile keeps the user's data folder (their sign-ins)
 * and moves only config; the private profile is sealed (M0 v8).
 */
export function profileVars(source: AgentSource, dataDir: string, platform: NodeJS.Platform): Record<string, string> {
  const dirs = profileDirs(dataDir, source);
  const common = {
    XDG_CONFIG_HOME: dirs.xdgConfig,
    // A test hook, but the only switch that keeps `~/.agents/skills` out; it moves nothing else.
    OPENCODE_TEST_HOME: dirs.home,
    OPENCODE_DISABLE_CLAUDE_CODE: '1',
    OPENCODE_DISABLE_PROJECT_CONFIG: '1',
    OPENCODE_DISABLE_AUTOUPDATE: '1',
  };
  if (source === 'user') return common;
  return {
    ...common,
    XDG_DATA_HOME: dirs.data,
    XDG_STATE_HOME: dirs.state,
    XDG_CACHE_HOME: dirs.cache,
    ...(platform === 'win32' ? { ProgramData: dirs.programData } : {}),
    OPENCODE_DISABLE_MODELS_FETCH: '1',
    OPENCODE_DISABLE_FREE_MODELS: '1',
  };
}

export interface ServerEnvOptions {
  source: AgentSource;
  dataDir: string;
  configDir: string;
  cwd: string;
  /** Provider keys and MCP values: in the server's env only, scrubbed from every shell. */
  secrets: Record<string, string>;
  /** Variables a pipeline declares for its tools. They stay visible to the shell. */
  extra?: Record<string, string>;
  platform?: NodeJS.Platform;
  base?: NodeJS.ProcessEnv;
}

export function serverEnv({ source, dataDir, configDir, cwd, secrets, extra = {}, platform = process.platform, base }: ServerEnvOptions): Record<string, string> {
  return childEnv({
    // The user may have moved their own data, state or cache folder; their sign-ins live there.
    allow: source === 'user' ? ['XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_CACHE_HOME'] : [],
    set: { ...extra, ...profileVars(source, dataDir, platform), OPENCODE_CONFIG_DIR: configDir, PWD: cwd, ...secrets },
    base,
  });
}

/** The environment for a session's shell: the server's, minus every secret and the server password. */
export function shellEnv(env: Record<string, string>, secretNames: string[]): Record<string, string> {
  const hidden = new Set([...secretNames, 'OPENCODE_PASSWORD'].map((name) => name.toUpperCase()));
  return Object.fromEntries(Object.entries(env).filter(([name]) => !hidden.has(name.toUpperCase())));
}

export interface SessionConfig {
  config: Record<string, unknown>;
  /** Variables the config references as `{env:NAME}`; their values go only into the server's env. */
  secrets: Record<string, string>;
}

/**
 * The per-session `opencode.json`. MCP values become `{env:NAME}` references, so no value is written
 * to disk. On Windows the shell is pinned to PowerShell, which ran every live check; otherwise it
 * would follow `SHELL`.
 */
export function sessionConfig(mcpServers: McpLaunch[] = [], platform: NodeJS.Platform = process.platform, systemRoot = process.env['SystemRoot'] ?? 'C:\\Windows'): SessionConfig {
  const secrets: Record<string, string> = {};
  const refs = (index: number, values: Record<string, string>) =>
    Object.fromEntries(
      Object.entries(values).map(([key, value], position) => {
        const name = `DASHAGENT_MCP_${index}_${position}`;
        secrets[name] = value;
        return [key, `{env:${name}}`];
      }),
    );
  const servers = Object.fromEntries(
    mcpServers.map((server, index) => [
      server.name,
      server.type === 'stdio'
        ? { type: 'local', command: [server.command, ...server.args], environment: refs(index, server.env) }
        : { type: 'remote', url: server.url, oauth: false, headers: refs(index, server.headers) },
    ]),
  );
  return {
    config: {
      ...(platform === 'win32' ? { shell: join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') } : {}),
      policies: [{ action: 'provider.use', resource: 'claude-agent', effect: 'deny' }],
      ...(mcpServers.length ? { mcp: { servers } } : {}),
    },
    secrets,
  };
}

/**
 * The real binary behind an `opencode` found on PATH. A Bun global shim (`opencode.exe` beside
 * `opencode.bunx`) holds a UTF-16LE path ending in `"`, relative to the shim folder's parent.
 * An npm `.cmd` shim points into its own `node_modules`.
 */
export function resolveUserBinary(hit: string, platform: NodeJS.Platform = process.platform): string | null {
  if (/\.(cmd|bat)$/i.test(hit)) {
    const real = join(dirname(hit), 'node_modules', '@opencode', 'cli', 'bin', 'opencode.exe');
    return existsSync(real) ? real : null;
  }
  const bunx = hit.replace(/\.exe$/i, '.bunx');
  if (platform === 'win32' && bunx !== hit && existsSync(bunx)) {
    const text = readFileSync(bunx).toString('utf16le');
    const end = text.indexOf('"');
    if (end <= 0) return null;
    const real = resolve(dirname(dirname(hit)), text.slice(0, end));
    return existsSync(real) ? real : null;
  }
  try {
    return realpathSync(hit);
  } catch {
    return null;
  }
}

export function parseVersion(output: string): string | null {
  return /(\d+\.\d+\.\d+)/.exec(output)?.[1] ?? null;
}

/** The server API this adapter speaks arrived in 2.x; 1.x is a different protocol. */
export const isSupportedVersion = (version: string | null) => version !== null && version.split('.')[0] === '2';
