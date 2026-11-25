import type { PermissionMode } from '@dashagent/types';
import type { McpLaunch } from '../adapter';
import { childEnv } from '../process';
import { cliMode } from './modes';

/** How a Claude Code process is started: arguments, MCP servers and environment. */

/** The session's MCP servers as a `--mcp-config` value. With `--strict-mcp-config`, nothing else loads. */
export function mcpConfig(servers: McpLaunch[] = []): string {
  const mcpServers = Object.fromEntries(
    servers.map((server) => [
      server.name,
      server.type === 'stdio'
        ? { type: 'stdio', command: server.command, args: server.args, env: server.env }
        : { type: 'http', url: server.url, headers: server.headers },
    ]),
  );
  return JSON.stringify({ mcpServers });
}

export interface LaunchOptions {
  mode: PermissionMode;
  model: string | null;
  resumeId?: string;
  mcpServers?: McpLaunch[];
}

/**
 * `--setting-sources ""` plus `--strict-mcp-config` keep the user's CLAUDE.md, rules, plugins, skills,
 * MCP servers and claude.ai connectors out; either flag alone leaks. `--permission-prompt-tool stdio`
 * (undocumented) routes permission requests to us as `can_use_tool` control requests.
 */
export function launchArgs({ mode, model, resumeId, mcpServers }: LaunchOptions): string[] {
  const args = [
    '-p',
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--permission-prompt-tool', 'stdio',
    '--setting-sources', '',
    '--strict-mcp-config',
    '--mcp-config', mcpConfig(mcpServers),
    '--permission-mode', cliMode(mode),
  ];
  if (model) args.push('--model', model);
  if (resumeId) args.push('--resume', resumeId);
  return args;
}

/** The allow-list environment, plus the user's own `CLAUDE_CONFIG_DIR` so their sign-in still resolves. */
export function claudeEnv(set: Record<string, string> = {}, base: NodeJS.ProcessEnv = process.env): Record<string, string> {
  return childEnv({ allow: ['CLAUDE_CONFIG_DIR'], set, base });
}
