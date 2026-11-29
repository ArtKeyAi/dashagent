import type { McpLaunch } from '@dashagent/agents';
import type { Holder, RunRecord } from '@dashagent/suite';
import type { ServiceContext } from '../context';

/**
 * M6d's MCP proxy: every MCP server a suite uses reaches agents only through the orchestrator, one endpoint per server
 * on 127.0.0.1 under the server's own name. The orchestrator holds the real connection (pooled per run), classes each
 * tool by its hints and the manifest's overrides, and gates calls. Keys never reach an agent's config. Filled by task 3.
 */

export interface McpProxy {
  /** The proxied servers a session of this holder gets. */
  servers(sessionOwner: Holder): McpLaunch[];
  close(): Promise<void>;
}

export async function openProxy(ctx: ServiceContext, run: RunRecord): Promise<McpProxy> {
  void ctx;
  void run;
  throw new Error('not implemented (M6d task 3)');
}

/** Calls one upstream tool (an MCP action's call, for task 2), through the run's pool when it has one. */
export async function callUpstreamTool(ctx: ServiceContext, suiteId: string, server: string, tool: string, args: Record<string, unknown>, runId?: string): Promise<unknown> {
  void ctx;
  void suiteId;
  void server;
  void tool;
  void args;
  void runId;
  throw new Error('not implemented (M6d task 3)');
}
