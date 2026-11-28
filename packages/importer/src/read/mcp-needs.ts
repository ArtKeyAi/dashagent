import { McpNeedName } from '@dashagent/pipeline';
import type { McpUse } from '../summary';

/**
 * MCP servers a text uses, from Claude's tool names: `mcp__<server>__<tool>`, and `mcp__<server>` alone in a tool
 * list. Names that can't be a need (capitals, `dashagent`, too long) are skipped: the import agent names those.
 */

const TOOL_NAME = /\bmcp__([A-Za-z0-9-][A-Za-z0-9_-]*?)(?:__([A-Za-z0-9_*-]+))?(?![A-Za-z0-9_-])/g;

export function mcpToolNames(text: string): Array<{ server: string; tool: string | null }> {
  const found: Array<{ server: string; tool: string | null }> = [];
  for (const match of text.matchAll(TOOL_NAME)) {
    const server = match[1]!;
    if (!McpNeedName.safeParse(server).success) continue;
    const tool = match[2] && !match[2].includes('*') ? match[2] : null;
    found.push({ server, tool });
  }
  return found;
}

/** Collects uses across files. `strong` is false for data and logs: a need found only there isn't required. */
export function newUses(): { add(text: string, foundIn: string, strong: boolean): void; list(): McpUse[] } {
  const uses = new Map<string, McpUse>();
  return {
    add(text, foundIn, strong) {
      for (const { server, tool } of mcpToolNames(text)) {
        const use = uses.get(server) ?? { name: server, tools: [], foundIn: [], required: false };
        uses.set(server, use);
        if (tool && !use.tools.includes(tool)) use.tools.push(tool);
        if (!use.foundIn.includes(foundIn)) use.foundIn.push(foundIn);
        use.required ||= strong;
      }
    },
    list: () => [...uses.values()].sort((a, b) => a.name.localeCompare(b.name)),
  };
}
