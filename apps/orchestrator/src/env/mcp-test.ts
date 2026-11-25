import { tmpdir } from 'node:os';
import { childEnv, killTree, type McpLaunch } from '@dashagent/agents';
import type { BoundValue, McpServer, McpTestResult } from '@dashagent/types';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { version } from '../../package.json';
import type { Keychain } from '../keychain';
import { resolveExecutable } from './command';

type Transport = Parameters<Client['connect']>[0];
type Tool = McpTestResult['tools'][number];

async function resolveValues(values: Record<string, BoundValue>, keychain: Keychain): Promise<Record<string, string>> {
  const resolved: Record<string, string> = {};
  for (const [name, bound] of Object.entries(values)) {
    if ('value' in bound) {
      resolved[name] = bound.value;
      continue;
    }
    const value = await keychain.get(bound.key);
    if (value === null) throw new Error(`The key ${bound.key} isn't stored. Add it under Keys, then try again.`);
    resolved[name] = bound.template ? bound.template.replaceAll('{key}', value) : value;
  }
  return resolved;
}

/** The raw key values behind a server's bound values, so they can be kept out of error messages. */
async function keyValues(server: McpServer, keychain: Keychain): Promise<string[]> {
  const bound = server.transport.type === 'stdio' ? server.transport.env : server.transport.headers;
  const values = await Promise.all(Object.values(bound).map((value) => ('key' in value ? keychain.get(value.key) : null)));
  return values.filter((value): value is string => Boolean(value));
}

/** A stored server with every bound value resolved: keys come from the keychain. */
export async function resolveServer(server: McpServer, keychain: Keychain): Promise<McpLaunch> {
  const { transport } = server;
  if (transport.type === 'stdio') {
    return { name: server.name, type: 'stdio', command: transport.command, args: transport.args, env: await resolveValues(transport.env, keychain) };
  }
  return { name: server.name, type: 'http', url: transport.url, headers: await resolveValues(transport.headers, keychain) };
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
    for (const secret of secrets) message = message.replaceAll(secret, '***');
    return { ok: false, tools: [], error: message, durationMs: now() - startedAt };
  } finally {
    clearTimeout(timer);
    // The SDK only signals its direct child; a runner such as npx leaves the real server below it.
    const pid = stdio?.pid;
    if (pid) await killTree(pid);
    await client.close().catch(() => {});
  }
}
