import { readFile } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import type { McpLaunch } from '@dashagent/agents';
import { agentControlled, BIN_DIR, HOOKS_FILE } from '@dashagent/pipeline';
import type { PipelineDeclares, PipelineMcpServer } from '@dashagent/types';
import { BRIDGE_NAME } from '../bridge';
import type { Keychain } from '../keychain';
import { boundKey, type SetupFile } from './setup';

/**
 * What every session a pipeline starts gets (M4 "What a step gets at run time"): its declared keys as environment
 * variables, its MCP servers, and its `bin/` first on PATH. Built at each launch, so key values are read from the
 * keychain then and live only in the agent's environment: never on a run record, in a file or in a log.
 */
export interface PipelineLaunch {
  env: Record<string, string>;
  mcpServers: McpLaunch[];
  /** The pipeline's hooks for `SessionOptions.hooks` (Claude format, the root filled in), or null when it has none. */
  hooks: Record<string, unknown> | null;
}

/** Claude plugins name their own folder this way in `.mcp.json`. */
export const PLUGIN_ROOT = 'CLAUDE_PLUGIN_ROOT';

const REFERENCE = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

/**
 * The pipeline's MCP servers with every `${NAME}` resolved: `${CLAUDE_PLUGIN_ROOT}` to the pipeline's folder, any
 * other name to the value of the declared key it names. A server that names an undeclared key or a key with no value
 * (or the app's own server name) is left out, and why is returned. Problems name keys, never values.
 */
export function resolveMcpServers(
  servers: PipelineMcpServer[],
  { folder, declared, values }: { folder: string; declared: string[]; values: Record<string, string> },
): { servers: McpLaunch[]; problems: string[] } {
  const resolved: McpLaunch[] = [];
  const problems: string[] = [];
  for (const server of servers) {
    // The app's tools reach agents as this server, and their permission prompts are answered by the app.
    if (server.name.toLowerCase() === BRIDGE_NAME) {
      problems.push(`The MCP server "${server.name}" can't run: that name is reserved for the app's own tools.`);
      continue;
    }
    const wrong = new Set<string>();
    // Keys only go in env and headers, which the adapters pass by reference. A command line or a URL is shown in the
    // process list, or written into an agent's config file.
    const fill = (text: string, keysAllowed: boolean) =>
      text.replace(REFERENCE, (match, name: string) => {
        if (name === PLUGIN_ROOT) return folder;
        if (!keysAllowed) {
          wrong.add(`puts \${${name}} in its command or URL, where other programs can read it; use env or headers instead`);
          return match;
        }
        const value = Object.hasOwn(values, name) ? values[name] : undefined;
        if (value !== undefined) return value;
        wrong.add(declared.includes(name) ? `needs the key ${name}, which isn't set up` : `uses \${${name}}, which the pipeline doesn't declare under keys`);
        return match;
      });
    const fillAll = (record: Record<string, string>) => Object.fromEntries(Object.entries(record).map(([name, value]) => [name, fill(value, true)]));
    const launch: McpLaunch =
      server.type === 'stdio'
        ? { name: server.name, type: 'stdio', command: fill(server.command, false), args: server.args.map((arg) => fill(arg, false)), env: fillAll(server.env) }
        : { name: server.name, type: 'http', url: fill(server.url, false), headers: fillAll(server.headers) };
    if (wrong.size > 0) problems.push(`The MCP server "${server.name}" ${[...wrong].join(' and ')}.`);
    else resolved.push(launch);
  }
  return { servers: resolved, problems };
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The `hooks` object of `hooks/hooks.json` as agents take it: event → matcher groups → command hooks, every field kept
 * (`timeout`, `async`…). Only command hooks stay, as the review lists them. `${CLAUDE_PLUGIN_ROOT}` becomes the folder
 * with forward slashes: Claude Code refuses the variable in hooks that don't come from an installed plugin.
 */
export function sessionHooks(file: unknown, folder: string): Record<string, unknown> | null {
  const root = folder.replaceAll('\\', '/');
  const fill = (value: unknown) => (typeof value === 'string' ? value.replaceAll(`\${${PLUGIN_ROOT}}`, root) : value);
  const hooks: Record<string, unknown> = {};
  for (const [event, groups] of Object.entries(isRecord(file) && isRecord(file['hooks']) ? file['hooks'] : {})) {
    const kept = (Array.isArray(groups) ? groups : []).flatMap((group: unknown) => {
      if (!isRecord(group) || !Array.isArray(group['hooks'])) return [];
      const handlers = group['hooks'].flatMap((handler: unknown) =>
        isRecord(handler) && handler['type'] === 'command' && typeof handler['command'] === 'string'
          ? [{ ...handler, command: fill(handler['command']), ...('commandWindows' in handler ? { commandWindows: fill(handler['commandWindows']) } : {}) }]
          : [],
      );
      return handlers.length > 0 ? [{ ...group, hooks: handlers }] : [];
    });
    if (kept.length > 0) hooks[event] = kept;
  }
  return Object.keys(hooks).length > 0 ? hooks : null;
}

/** PATH with the pipeline's `bin/` first. Windows may spell the inherited variable `Path`; every adapter replaces any spelling. */
export function binPath(folder: string, base: NodeJS.ProcessEnv = process.env): string {
  const inherited = Object.entries(base).find(([name]) => name.toUpperCase() === 'PATH')?.[1];
  const bin = join(folder, BIN_DIR);
  return inherited ? `${bin}${delimiter}${inherited}` : bin;
}

/**
 * Builds a session's launch for a pipeline: each declared key bound to a stored key, under its declared name (no other
 * key), the MCP servers, the hooks and PATH. `problems` lists what's missing: a step fails on any; a chat runs without it.
 * Only steps, coordinators and the pipeline's chat use it: import sessions never get a pipeline's hooks.
 */
export async function pipelineLaunch({
  folder,
  declares,
  setup,
  keychain,
  base,
}: {
  /** The pipeline's real path, as the session's working folder. */
  folder: string;
  declares: PipelineDeclares;
  setup: SetupFile;
  keychain: Keychain;
  base?: NodeJS.ProcessEnv;
}): Promise<{ launch: PipelineLaunch; problems: string[] }> {
  const problems: string[] = [];
  const values: Record<string, string> = {};
  for (const key of declares.keys) {
    const bound = boundKey(setup, key.name);
    const value = bound ? await keychain.get(bound) : null;
    if (value !== null) values[key.name] = value;
    else if (key.required) problems.push(bound ? `The key ${key.name} uses ${bound}, which isn't in the keychain.` : `The key ${key.name} isn't set up.`);
  }
  const mcp = resolveMcpServers(declares.mcpServers, { folder, declared: declares.keys.map((key) => key.name), values });
  // A key named like an agent's own variable (ANTHROPIC_API_KEY…) would change how the agent signs in or which
  // provider it uses, so it reaches MCP servers only, never the agent's process.
  const agentEnv = Object.fromEntries(Object.entries(values).filter(([name]) => !agentControlled(name)));
  // The loader has checked the file already; it's read again for the groups and fields `declares.hooks` flattens.
  const hooks = declares.hooks.length > 0 ? sessionHooks(JSON.parse((await readFile(join(folder, HOOKS_FILE), 'utf8')).replace(/^﻿/, '')), folder) : null;
  const env: Record<string, string> = { ...agentEnv };
  // Hook scripts written for Claude plugins find their folder through this variable.
  if (hooks) env[PLUGIN_ROOT] = folder.replaceAll('\\', '/');
  // PATH last, so it wins over any spelling a key might use.
  if (declares.hasBin) env['PATH'] = binPath(folder, base);
  return { launch: { env, mcpServers: mcp.servers, hooks }, problems: [...problems, ...mcp.problems] };
}
