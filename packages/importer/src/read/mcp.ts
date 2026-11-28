import type { PipelineMcpServer } from '@dashagent/types';
import { z } from 'zod';
import { asString, isRecord } from '../files';
import { keyName, PLUGIN_VARS, RESERVED_ENV } from '../names';
import {
  addDomainFromUrl,
  addKey,
  addReferencedFiles,
  addScript,
  addToolsFromCommand,
  note,
  type Bag,
} from './collect';

/**
 * MCP servers in every spelling the sources use (Claude `.mcp.json`, Codex snake_case and portable `mcp.json`, Codex
 * `config.toml`, OpenCode, Goose extensions, registry entries), normalized to `PipelineMcpServer` in Claude's format.
 * Keys reach a server only through `env` and headers at run time, so a key in a command, its args or a URL leaves the
 * server out with a note instead of a pipeline that fails at launch.
 */

const Url = z.string().url();

/** Rewrites a source's variables into the pipeline's: plugin root, user_config values, Goose and OpenCode forms. */
export function rewriteVars(text: string, options: { goose?: boolean } = {}): string {
  let out = text
    .replace(/\$\{user_config\.([A-Za-z0-9_]+)\}/g, (_, name: string) => `\${${keyName(name)}}`)
    .replace(/\$\{PLUGIN_ROOT\}|\$PLUGIN_ROOT\b|\{\{\s*recipe_dir\s*\}\}|\$\{CLAUDE_PROJECT_DIR\}|\$CLAUDE_PROJECT_DIR\b/g, '${CLAUDE_PLUGIN_ROOT}')
    .replace(/\$\{(?:CLAUDE_)?PLUGIN_DATA\}|\$(?:CLAUDE_)?PLUGIN_DATA\b/g, '${CLAUDE_PLUGIN_ROOT}/.data')
    .replace(/\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g, '${$1}');
  if (options.goose) out = out.replace(/\$([A-Z_][A-Z0-9_]*)\b/g, '${$1}');
  return out;
}

/** `${name}` and `${NAME:-default}` become `${NAME}`, the form the run-time resolver fills; the plugin root stays. */
function normalizeRefs(text: string): string {
  return text.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-[^}]*)?\}/g, (_, name: string) =>
    name === 'CLAUDE_PLUGIN_ROOT' || PLUGIN_VARS.has(name) ? `\${${name}}` : `\${${keyName(name)}}`,
  );
}

/** Every `${NAME}` the resolver would have to fill with a key: all but the plugin root. */
function allRefs(text: string): string[] {
  return [...new Set([...text.matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g)].map((match) => match[1]!))].filter((name) => name !== 'CLAUDE_PLUGIN_ROOT');
}

export interface McpInput {
  name: string;
  raw: Record<string, unknown>;
  file: string;
  /** For the review: how the source spelled the transport. */
  transport?: string;
  goose?: boolean;
}

/** Normalizes one server entry and records its keys, domains, tools and command. Null when it's left out. */
export function addMcpServer(bag: Bag, input: McpInput): PipelineMcpServer | null {
  const { name, raw, file } = input;
  const rewrite = (text: string) => normalizeRefs(rewriteVars(text, { goose: input.goose }));
  if (name.toLowerCase() === 'dashagent') {
    note(bag, `The MCP server "${name}" in ${file} was left out: that name is reserved for the app's own tools.`);
    return null;
  }
  if (bag.mcp.some((item) => item.server.name === name)) {
    note(bag, `Two MCP servers are called "${name}"; the one in ${bag.mcp.find((item) => item.server.name === name)!.file} was kept.`);
    return null;
  }
  if (raw.enabled === false || raw.disabled === true) {
    note(bag, `The MCP server "${name}" in ${file} is turned off; it was left out.`);
    return null;
  }

  const helper = asString(raw.headersHelper) ?? asString(raw.http_headers_helper);
  if (helper) {
    addScript(bag, { path: file, kind: 'plugin', runs: helper, when: `headers for ${name}`, detail: `headersHelper of ${name}` });
    note(bag, `The MCP server "${name}" gets headers from a command (${helper}); that command isn't kept. Add its key by hand if it needs one.`);
  }

  const commandValue = raw.command ?? raw.cmd;
  const commandList = Array.isArray(commandValue) ? commandValue.filter((item): item is string => typeof item === 'string') : null;
  const command = commandList ? commandList[0] : asString(commandValue);
  const url = asString(raw.url) ?? asString(raw.serverUrl) ?? asString(raw.httpUrl) ?? asString(raw.uri);

  let server: PipelineMcpServer;
  if (command) {
    const args = [...(commandList?.slice(1) ?? []), ...(Array.isArray(raw.args) ? raw.args.filter((a): a is string => typeof a === 'string') : [])].map(rewrite);
    const env: Record<string, string> = {};
    for (const source of [raw.env, raw.envs, raw.environment]) {
      if (isRecord(source)) for (const [key, value] of Object.entries(source)) if (typeof value === 'string') env[key] = rewrite(value);
    }
    for (const item of [...(Array.isArray(raw.env_vars) ? raw.env_vars : []), ...(Array.isArray(raw.env_keys) ? raw.env_keys : [])]) {
      const variable = typeof item === 'string' ? item : isRecord(item) ? asString(item.name) : null;
      if (!variable) continue;
      // A system variable passed through (PATH, HOME…) isn't a key; the server inherits it or goes without.
      if (RESERVED_ENV.has(variable.toUpperCase()) || PLUGIN_VARS.has(variable)) note(bag, `The MCP server "${name}" asks for ${variable} from the environment; that isn't a key and was left out of its env.`);
      else env[variable] = `\${${keyName(variable)}}`;
    }
    server = { name, type: 'stdio', command: rewrite(command), args, env };
  } else if (url) {
    const headers: Record<string, string> = {};
    for (const source of [raw.headers, raw.http_headers]) {
      if (isRecord(source)) for (const [key, value] of Object.entries(source)) if (typeof value === 'string') headers[key] = rewrite(value);
    }
    if (isRecord(raw.env_http_headers)) {
      for (const [header, variable] of Object.entries(raw.env_http_headers)) if (typeof variable === 'string') headers[header] = `\${${keyName(variable)}}`;
    }
    const bearerVar = asString(raw.bearer_token_env_var);
    if (bearerVar) headers.Authorization = `Bearer \${${keyName(bearerVar)}}`;
    const bearer = asString(raw.bearer_token);
    if (bearer) {
      // The copy's secret scan has made a literal token a reference already; anything else literal becomes one here.
      const reference = /^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/.test(rewrite(bearer)) ? rewrite(bearer) : `\${${keyName(`${name}_bearer_token`)}}`;
      if (reference !== rewrite(bearer)) note(bag, `The MCP server "${name}" in ${file} had a literal bearer token; the pipeline uses the key ${reference.slice(2, -1)} instead.`);
      headers.Authorization = `Bearer ${reference}`;
    }
    for (const key of Array.isArray(raw.env_keys) ? raw.env_keys : []) {
      if (typeof key === 'string' && !Object.values(headers).some((value) => value.includes(`\${${key}}`))) {
        note(bag, `The MCP server "${name}" reads ${key} from the environment; it's offered as a key.`);
      }
    }
    server = { name, type: 'http', url: rewrite(url), headers };
    if (isRecord(raw.oauth) || raw.auth === 'oauth') note(bag, `The MCP server "${name}" signs in with OAuth: the user signs in when it asks. No key is stored.`);
  } else {
    note(bag, `The MCP server "${name}" in ${file} has no command or URL; it was left out.`);
    return null;
  }

  // At run time only ${CLAUDE_PLUGIN_ROOT} is filled in a command line or URL; keys reach env and headers only, and
  // every other reference must be a declared key, or the step fails before it starts (task 6's resolver).
  const lineText = server.type === 'stdio' ? [server.command, ...server.args].join(' ') : server.url;
  // A server left out below still shows on the review, as not kept: the user sees every program the source runs.
  const listDropped = () => {
    if (server.type === 'stdio') addScript(bag, { path: file, kind: 'mcpCommand', runs: lineText, when: null, detail: `stdio MCP server ${name} (left out)` });
  };
  const lineRefs = allRefs(lineText);
  if (lineRefs.length > 0) {
    listDropped();
    note(
      bag,
      `The MCP server "${name}" uses ${lineRefs.map((ref) => `\${${ref}}`).join(', ')} in its ${server.type === 'stdio' ? 'command line' : 'URL'}. ` +
        'Dashagent passes keys only through env and headers, so it was left out; add it by hand if you need it.',
    );
    return null;
  }
  if (server.type === 'http' && !Url.safeParse(server.url).success) {
    note(bag, `The MCP server "${name}" has no valid URL (${server.url || 'empty'}); it was left out.`);
    return null;
  }

  const values = server.type === 'stdio' ? Object.values(server.env) : Object.values(server.headers);
  const refs = [...new Set(values.flatMap(allRefs))];
  const notKeys = refs.filter((ref) => RESERVED_ENV.has(ref) || PLUGIN_VARS.has(ref));
  if (notKeys.length > 0) {
    listDropped();
    note(bag, `The MCP server "${name}" uses ${notKeys.map((ref) => `\${${ref}}`).join(', ')}, which the app can't fill in; it was left out.`);
    return null;
  }
  for (const ref of refs) addKey(bag, ref, file);
  if (server.type === 'stdio') {
    const line = [server.command, ...server.args].join(' ');
    addScript(bag, { path: file, kind: 'mcpCommand', runs: line, when: null, detail: `stdio MCP server ${name}` });
    addToolsFromCommand(bag, line);
    addReferencedFiles(bag, line, 'file an MCP server runs', file);
    if (/\$\{CLAUDE_PLUGIN_ROOT\}\/\.data/.test(JSON.stringify(server))) {
      note(bag, `\${CLAUDE_PLUGIN_DATA} in "${name}" now points at .data/ in the pipeline folder.`);
    }
  } else {
    addDomainFromUrl(bag, server.url, file);
  }
  bag.mcp.push({ server, file, refs, transport: input.transport ?? transportOf(raw, server) });
  return server;
}

function transportOf(raw: Record<string, unknown>, server: PipelineMcpServer): string {
  const type = asString(raw.type) ?? asString(raw.transport);
  return type ?? (server.type === 'stdio' ? 'stdio' : 'http (no type key)');
}

/** A whole `mcpServers` map, or a bare map of server objects. */
export function addMcpFile(bag: Bag, value: unknown, file: string): void {
  if (!isRecord(value)) return;
  const map = isRecord(value.mcpServers) ? value.mcpServers : isRecord(value.mcp_servers) ? value.mcp_servers : value;
  bag.handled.add(file);
  for (const [name, raw] of Object.entries(map)) {
    if (isRecord(raw) && (raw.command !== undefined || raw.url !== undefined || raw.serverUrl !== undefined || raw.type !== undefined)) {
      addMcpServer(bag, { name, raw, file });
    }
  }
}

/** OpenCode's `mcp` block (V1 map or V2 `servers`). */
export function addOpencodeMcp(bag: Bag, value: unknown, file: string): void {
  if (!isRecord(value) || !isRecord(value.mcp)) return;
  const map = isRecord(value.mcp.servers) ? value.mcp.servers : value.mcp;
  bag.handled.add(file);
  for (const [name, raw] of Object.entries(map)) {
    if (!isRecord(raw)) continue;
    addMcpServer(bag, { name, raw: { ...raw, env: raw.environment }, file, transport: `opencode ${asString(raw.type) ?? ''}`.trim() });
  }
}
