import type { GateSpec, McpToolOverride } from '@dashagent/types';

/** An MCP tool as `tools/list` gives it: its name and the server's own hints. */
export interface McpToolDescription {
  name: string;
  title?: string;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint?: boolean };
}

/**
 * How a proxied MCP tool is classed (M6d, your answer 6): `readOnlyHint: true` reads and is never gated; an explicit
 * `destructiveHint: true` is a `delete` gate; anything else is an `approval` gate. The manifest's override wins.
 * `per`: send, publish and delete ask on every call; money and approval once per run. Filled by task 3.
 */
export function classifyTool(tool: McpToolDescription, override?: McpToolOverride): { gate: GateSpec; per: 'run' | 'call' } | 'read' {
  void tool;
  void override;
  throw new Error('not implemented (M6d task 3)');
}
