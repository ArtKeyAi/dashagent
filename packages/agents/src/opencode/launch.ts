import { join } from 'node:path';
import type { McpLaunch } from '../adapter';
import { childEnv } from '../process';

/**
 * How the engine (the app's private OpenCode) is launched: a sealed profile (M2 spike, `docs/milestones/m2/opencode.md`).
 * M6f: a user-installed OpenCode is no longer used, so this is the only profile.
 */

/** Our own server, never the user's background service: stdio keeps it tied to us, port 0 avoids theirs. */
export const SERVER_ARGS = ['serve', '--hostname', '127.0.0.1', '--stdio', '--port', '0'];

/** App-owned folders, kept short for Windows paths. */
export function profileDirs(dataDir: string) {
  const root = join(dataDir, 'opencode', 'p');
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

/** The variables that seal the profile (M0 v8): every folder is the app's, and no catalog or free models are fetched. */
export function profileVars(dataDir: string, platform: NodeJS.Platform): Record<string, string> {
  const dirs = profileDirs(dataDir);
  return {
    XDG_CONFIG_HOME: dirs.xdgConfig,
    // A test hook, but the only switch that keeps `~/.agents/skills` out; it moves nothing else.
    OPENCODE_TEST_HOME: dirs.home,
    OPENCODE_DISABLE_CLAUDE_CODE: '1',
    OPENCODE_DISABLE_PROJECT_CONFIG: '1',
    OPENCODE_DISABLE_AUTOUPDATE: '1',
    XDG_DATA_HOME: dirs.data,
    XDG_STATE_HOME: dirs.state,
    XDG_CACHE_HOME: dirs.cache,
    ...(platform === 'win32' ? { ProgramData: dirs.programData } : {}),
    OPENCODE_DISABLE_MODELS_FETCH: '1',
    OPENCODE_DISABLE_FREE_MODELS: '1',
  };
}

export interface ServerEnvOptions {
  dataDir: string;
  configDir: string;
  cwd: string;
  /** Provider keys and MCP values: in the server's env only, scrubbed from every shell. */
  secrets: Record<string, string>;
  /** Variables a suite declares for its tools. They stay visible to the shell. */
  extra?: Record<string, string>;
  platform?: NodeJS.Platform;
  base?: NodeJS.ProcessEnv;
}

export function serverEnv({ dataDir, configDir, cwd, secrets, extra = {}, platform = process.platform, base }: ServerEnvOptions): Record<string, string> {
  return childEnv({
    set: { ...extra, ...profileVars(dataDir, platform), OPENCODE_CONFIG_DIR: configDir, PWD: cwd, ...secrets },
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
