import { tmpdir } from 'node:os';
import { childEnv, killTree, type McpLaunch } from '@dashagent/agents';
import { KEY_PLACEHOLDER, type BoundValue, type McpServer, type McpTestResult, type McpTransport } from '@dashagent/types';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { version } from '../../package.json';
import type { Keychain } from '../keychain';
import { resolveExecutable } from './command';

type Transport = Parameters<Client['connect']>[0];
type Tool = McpTestResult['tools'][number];

/** A stored key's value; a key that isn't stored stops the launch, by name. */
async function storedValue(keychain: Keychain, name: string): Promise<string> {
  const value = await keychain.get(name);
  if (value === null) throw new Error(`The key ${name} isn't stored. Add it under Keys, then try again.`);
  return value;
}

async function resolveValues(values: Record<string, BoundValue>, keychain: Keychain): Promise<Record<string, string>> {
  const resolved: Record<string, string> = {};
  for (const [name, bound] of Object.entries(values)) {
    if ('value' in bound) {
      resolved[name] = bound.value;
      continue;
    }
    const value = await storedValue(keychain, bound.key);
    // A function, so a `$` in the key is never read as a replacement pattern.
    resolved[name] = bound.template ? bound.template.replaceAll('{key}', () => value) : value;
  }
  return resolved;
}

/** The key names in a text's `{{key:NAME}}` placeholders. */
export const placeholderKeys = (text: string): string[] => [...text.matchAll(KEY_PLACEHOLDER)].map((match) => match[1]!);

/** The `{{key:NAME}}` placeholders in a stdio server's args or an HTTP server's URL. */
export const transportPlaceholders = (transport: McpTransport): string[] =>
  [...new Set(transport.type === 'stdio' ? transport.args.flatMap(placeholderKeys) : placeholderKeys(transport.url))];

/** Every stored key a server reads: its env or header slots and its placeholders. */
export function transportKeys(transport: McpTransport): string[] {
  const values = transport.type === 'stdio' ? transport.env : transport.headers;
  return [...new Set([...Object.values(values).flatMap((value) => ('key' in value ? [value.key] : [])), ...transportPlaceholders(transport)])];
}

/** The transport with its slots and placeholders reading other stored keys (`renames`: slot to stored key). */
export function renameKeys(transport: McpTransport, renames: ReadonlyMap<string, string>): McpTransport {
  const rename = (record: Record<string, BoundValue>) =>
    Object.fromEntries(Object.entries(record).map(([name, value]) => [name, 'key' in value ? { ...value, key: renames.get(value.key) ?? value.key } : value]));
  const text = (value: string) => value.replace(KEY_PLACEHOLDER, (match, name: string) => (renames.has(name) ? `{{key:${renames.get(name)}}}` : match));
  return transport.type === 'stdio'
    ? { ...transport, args: transport.args.map(text), env: rename(transport.env) }
    : { ...transport, url: text(transport.url), headers: rename(transport.headers) };
}

/** Puts the stored keys in a text's placeholders: as they are in an argument, URL-encoded in a URL. */
async function fillPlaceholders(text: string, keychain: Keychain, encode: boolean): Promise<string> {
  const values = new Map<string, string>();
  for (const name of placeholderKeys(text)) if (!values.has(name)) values.set(name, await storedValue(keychain, name));
  return text.replace(KEY_PLACEHOLDER, (_match, name: string) => (encode ? encodeURIComponent(values.get(name)!) : values.get(name)!));
}

/** The raw key values behind a server's slots and placeholders, so they can be kept out of error messages. */
async function keyValues(server: McpServer, keychain: Keychain): Promise<string[]> {
  const values = await Promise.all(transportKeys(server.transport).map((key) => keychain.get(key)));
  return values.filter((value): value is string => Boolean(value));
}

/** A stored server with every bound value and placeholder resolved: keys come from the keychain. */
export async function resolveServer(server: McpServer, keychain: Keychain): Promise<McpLaunch> {
  const { transport } = server;
  if (transport.type === 'stdio') {
    const args = await Promise.all(transport.args.map((arg) => fillPlaceholders(arg, keychain, false)));
    return { name: server.name, type: 'stdio', command: transport.command, args, env: await resolveValues(transport.env, keychain) };
  }
  return { name: server.name, type: 'http', url: await fillPlaceholders(transport.url, keychain, true), headers: await resolveValues(transport.headers, keychain) };
}

async function listTools(client: Client, transport: Transport, timeoutMs: number): Promise<Tool[]> {
  await client.connect(transport, { timeout: timeoutMs });
  const tools: Tool[] = [];
  let cursor: string | undefined;
  do {
    const page = await client.listTools(cursor ? { cursor } : undefined, { timeout: timeoutMs });
    tools.push(...page.tools.map((tool) => ({ name: tool.name, description: tool.description ?? null })));
    cursor = page.nextCursor;
  } while (cursor);
  return tools;
}

/**
 * Starts a stored MCP server once, lists its tools and ends it. A stdio server gets only the
 * allow-listed environment plus its own bound values, and its process tree is always ended.
 */
export async function testMcpServer(
  server: McpServer,
  keychain: Keychain,
  { timeoutMs = 30_000, now = Date.now }: { timeoutMs?: number; now?: () => number } = {},
): Promise<McpTestResult> {
  const startedAt = now();
  const client = new Client({ name: 'dashagent', version });
  let stdio: StdioClientTransport | undefined;
  let stderr = '';
  let secrets: string[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    const launch = await resolveServer(server, keychain);
    secrets = await keyValues(server, keychain);

    let transport: Transport;
    if (launch.type === 'stdio') {
      const env = childEnv({ set: launch.env });
      const { file, args } = resolveExecutable(launch.command, env);
      stdio = new StdioClientTransport({ command: file, args: [...args, ...launch.args], env, cwd: tmpdir(), stderr: 'pipe' });
      stdio.stderr?.on('data', (chunk: Buffer) => (stderr = (stderr + chunk.toString()).slice(-2_000)));
      transport = stdio;
    } else {
      transport = new StreamableHTTPClientTransport(new URL(launch.url), { requestInit: { headers: launch.headers } });
    }

    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`The server didn't answer within ${timeoutMs / 1000} s.`)), timeoutMs);
    });
    const tools = await Promise.race([listTools(client, transport, timeoutMs), deadline]);
    return { ok: true, tools, error: null, durationMs: now() - startedAt };
  } catch (error) {
    const output = stderr.trim().split(/\r?\n/).slice(-5).join('\n');
    let message = (error as Error).message + (output ? `\n${output}` : '');
    // A key in a URL shows there encoded.
    for (const secret of secrets) for (const form of [secret, encodeURIComponent(secret)]) message = message.replaceAll(form, '***');
    return { ok: false, tools: [], error: message, durationMs: now() - startedAt };
  } finally {
    clearTimeout(timer);
    // The SDK only signals its direct child; a runner such as npx leaves the real server below it.
    const pid = stdio?.pid;
    if (pid) await killTree(pid);
    await client.close().catch(() => {});
  }
}
