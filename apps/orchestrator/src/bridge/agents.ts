import type { AgentSession } from '@dashagent/agents';
import type { AgentId } from '@dashagent/types';
import { BRIDGE_NAME } from './server';

/**
 * How each agent names a bridge tool in its `permission` and `tool` events (bridge spike, `docs/milestones/m3/bridge.md`).
 * The orchestrator answers the agents' own permission requests for bridge tools, because the bridge applies its own
 * policy. Only the session's own tools match exactly, so another MCP server's tool is never answered this way, as long
 * as no other server passed to a session is named `dashagent` (callers must refuse that name).
 */
const PREFIX: Record<AgentId, string> = {
  claude: `mcp__${BRIDGE_NAME}__`,
  codex: `${BRIDGE_NAME}.`,
  opencode: `${BRIDGE_NAME}_`,
  antigravity: `mcp_${BRIDGE_NAME}_`,
};

export const agentToolName = (agentId: AgentId, tool: string) => PREFIX[agentId] + tool;

export function isBridgeTool(agentId: AgentId, toolName: string, tools: readonly { name: string }[]): boolean {
  return tools.some((tool) => agentToolName(agentId, tool.name) === toolName);
}

/**
 * Answers the session's permission requests for its bridge tools with allow, as they arrive. Other events are left
 * to the caller, which should also leave these requests out of its own cards. Returns the unsubscribe function.
 */
export function allowBridgeTools(session: AgentSession, tools: readonly { name: string }[]): () => void {
  return session.onEvent((event) => {
    if (event.type !== 'permission' || !isBridgeTool(session.agentId, event.toolName, tools)) return;
    session.answer(event.requestId, { type: 'permission', decision: 'allow' }).catch(() => {
      // The request was withdrawn (the turn ended or was stopped): nothing to answer.
    });
  });
}
