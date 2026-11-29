import type { AgentSession } from '@dashagent/agents';
import type { AgentId } from '@dashagent/types';
import { BRIDGE_NAME } from './server';

/**
 * How each agent names a bridge tool in its `permission` and `tool` events (bridge spike, `docs/milestones/m3/bridge.md`).
 * The orchestrator answers the agents' own permission requests for bridge tools, because the bridge applies its own
 * policy. Only the session's own tools match exactly, so another MCP server's tool is never answered this way, as long
 * as no other server passed to a session is named `dashagent` (callers must refuse that name).
 */
const PREFIX: Record<AgentId, (server: string) => string> = {
  claude: (server) => `mcp__${server}__`,
  codex: (server) => `${server}.`,
  opencode: (server) => `${server}_`,
  antigravity: (server) => `mcp_${server}_`,
};

/** A tool's name as the agent gives it, for the bridge's own tools or (M6d) a proxied server's (`server`). */
export const agentToolName = (agentId: AgentId, tool: string, server = BRIDGE_NAME) => PREFIX[agentId](server) + tool;

export function isBridgeTool(agentId: AgentId, toolName: string, tools: readonly { name: string }[]): boolean {
  return tools.some((tool) => agentToolName(agentId, tool.name) === toolName);
}

/**
 * Answers the session's permission requests for its bridge tools with allow, as they arrive. Other events are left
 * to the caller, which should also leave these requests out of its own cards. Returns the unsubscribe function.
 */
export function allowBridgeTools(session: AgentSession, tools: readonly { name: string }[]): () => void {
  return allowTools(session, (toolName) => isBridgeTool(session.agentId, toolName, tools));
}

/** Answers the session's permission requests for the tools `owns` names (M6d: bridge and proxied tools) with allow. */
export function allowTools(session: AgentSession, owns: (toolName: string) => boolean): () => void {
  return session.onEvent((event) => {
    if (event.type !== 'permission' || !owns(event.toolName)) return;
    session.answer(event.requestId, { type: 'permission', decision: 'allow' }).catch(() => {
      // The request was withdrawn (the turn ended or was stopped): nothing to answer.
    });
  });
}
