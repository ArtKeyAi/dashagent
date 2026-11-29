import { childEnv, killTree, type McpLaunch } from '@dashagent/agents';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { version } from '../../package.json';
import type { ToolResult } from '../bridge';
import { resolveExecutable } from '../env/command';

/**
 * One real connection to an MCP server the orchestrator holds for the proxy (M6d), as `env/mcp-test.ts` makes them: a
 * stdio child started in the suite folder with the allow-listed environment plus its own values (its keys), or a
 * remote server with its URL and headers. Its `tools/list` is read once, when it connects.
 */
export interface Upstream {
  tools: Tool[];
  /** Calls one tool. Never throws: a failure is a tool error, with no key value in its text. */
  call(tool: string, args: Record<string, unknown>, signal: AbortSignal): Promise<ToolResult>;
  close(): Promise<void>;
}

const CONNECT_MS = 30_000;
/** Long tools (a crawl, a render) may run for minutes; the agent's own limit and the run's stop end a call sooner. */
const CALL_MS = 15 * 60_000;

export const toolFailure = (text: string): ToolResult => ({ content: [{ type: 'text', text }], isError: true });

/** The values a launch holds (its keys among them), in every form an error message might show them. */
function secretsOf(launch: McpLaunch): string[] {
  const values = Object.values(launch.type === 'stdio' ? launch.env : launch.headers).flatMap((value) => [value, ...value.split(/\s+/)]);
  return [...new Set(values.filter((value) => value.length >= 6).flatMap((value) => [value, encodeURIComponent(value)]))];
}

export async function connectUpstream(launch: McpLaunch, cwd: string, env: Record<string, string> = {}): Promise<Upstream> {
  const client = new Client({ name: 'dashagent', version });
  const secrets = secretsOf(launch);
  const clean = (text: string) => secrets.reduce((out, secret) => out.replaceAll(secret, '***'), text);
  let stdio: StdioClientTransport | null = null;
  let stderr = '';
  const close = async () => {
    // The SDK only signals its direct child; a runner such as npx leaves the real server below it.
    const pid = stdio?.pid;
    if (pid) await killTree(pid).catch(() => {});
    await client.close().catch(() => {});
  };
  try {
    if (launch.type === 'stdio') {
      const childVars = childEnv({ set: { ...env, ...launch.env } });
      const { file, args } = resolveExecutable(launch.command, childVars);
      stdio = new StdioClientTransport({ command: file, args: [...args, ...launch.args], env: childVars, cwd, stderr: 'pipe' });
      stdio.stderr?.on('data', (chunk: Buffer) => (stderr = (stderr + chunk.toString()).slice(-2_000)));
      await client.connect(stdio, { timeout: CONNECT_MS });
    } else {
      await client.connect(new StreamableHTTPClientTransport(new URL(launch.url), { requestInit: { headers: launch.headers } }), { timeout: CONNECT_MS });
    }
    const tools: Tool[] = [];
    let cursor: string | undefined;
    do {
      const page = await client.listTools(cursor ? { cursor } : undefined, { timeout: CONNECT_MS });
      tools.push(...page.tools);
      cursor = page.nextCursor;
    } while (cursor);
    return {
      tools,
      async call(tool, args, signal) {
        try {
          return (await client.callTool({ name: tool, arguments: args }, undefined, { signal, timeout: CALL_MS, resetTimeoutOnProgress: true })) as ToolResult;
        } catch (error) {
          return toolFailure(clean(`The MCP server ${launch.name} failed: ${(error as Error).message}`));
        }
      },
      close,
    };
  } catch (error) {
    await close();
    const output = stderr.trim().split(/\r?\n/).slice(-5).join('\n');
    throw new Error(clean(`The MCP server ${launch.name} couldn't start: ${(error as Error).message}${output ? `\n${output}` : ''}`));
  }
}
