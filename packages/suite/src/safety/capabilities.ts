import type { CapabilityInfo, McpNeed } from '@dashagent/types';
import type { Suite } from '../load';
import { classifyTool, toolSource, type McpToolDescription } from './tools';

type CapabilitySuite = Pick<Suite, 'agents' | 'agentPolicies' | 'actions' | 'declares'> & { mcp?: McpNeed[] };

/** The suite's MCP servers by name: its `mcp:` needs and its `.mcp.json` servers. */
export function mcpServerNames(suite: CapabilitySuite): string[] {
  return [...new Set([...(suite.mcp ?? []).map((need) => need.name), ...suite.declares.mcpServers.map((server) => server.name)])];
}

/** The manifest's override of one MCP tool (`mcp.<server>.tools.<tool>`), if any. */
export function toolOverride(suite: { mcp?: McpNeed[] }, server: string, tool: string) {
  const tools = suite.mcp?.find((need) => need.name === server)?.tools ?? {};
  return Object.hasOwn(tools, tool) ? tools[tool] : undefined;
}

/**
 * Everything a suite's runs can do that may be gated: subagents, actions, and its MCP servers' tools. A server's tools
 * come from `tools` (its `tools/list`) when given, else only the manifest's overrides name them.
 */
export function capabilities(suite: CapabilitySuite, tools: Record<string, McpToolDescription[]> = {}): CapabilityInfo[] {
  const list: CapabilityInfo[] = [];
  for (const agent of suite.agents) {
    const policy = suite.agentPolicies.find((item) => item.agent === agent.name);
    const gate = policy?.gate ?? null;
    list.push({ id: `agent:${agent.name}`, kind: 'agent', title: agent.name, gate, per: gate ? 'run' : null, source: 'manifest', reservedKeys: policy?.keys ?? [] });
  }
  for (const action of suite.actions) {
    const gate = action.gate;
    list.push({ id: `action:${action.name}`, kind: 'action', title: action.title, gate, per: gate ? 'call' : null, source: 'manifest', reservedKeys: action.keys, quick: action.quick });
  }
  for (const server of mcpServerNames(suite)) {
    const listed = Object.hasOwn(tools, server) ? tools[server]! : [];
    const overrides = suite.mcp?.find((need) => need.name === server)?.tools ?? {};
    const named: McpToolDescription[] = [...listed, ...Object.keys(overrides).filter((name) => !listed.some((tool) => tool.name === name)).map((name) => ({ name }))];
    for (const tool of named) {
      const override = toolOverride(suite, server, tool.name);
      const found = listed.some((item) => item.name === tool.name) ? tool : null;
      const cls = classifyTool(tool, override);
      list.push({
        id: `mcp:${server}/${tool.name}`,
        kind: 'tool',
        title: `${server}: ${tool.title ?? tool.name}`,
        gate: cls === 'read' ? null : cls.gate,
        per: cls === 'read' ? null : cls.per,
        source: toolSource(found, override),
        reservedKeys: [],
      });
    }
  }
  return list;
}
