import type { GateKind, GateSpec, McpToolOverride } from '@dashagent/types';

/** An MCP tool as `tools/list` gives it: its name and the server's own hints. */
export interface McpToolDescription {
  name: string;
  title?: string;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint?: boolean };
}

export type ToolClass = { gate: GateSpec; per: 'run' | 'call' } | 'read';

/** Send, publish and delete ask on every call; money and approval once per run. */
export const perOf = (kind: GateKind): 'run' | 'call' => (kind === 'send' || kind === 'publish' || kind === 'delete' ? 'call' : 'run');

/** Where a tool's class comes from: the manifest's override, the server's own hints, or the default for a tool with none. */
export function toolSource(tool: McpToolDescription | null, override?: McpToolOverride): 'manifest' | 'hint' | 'default' {
  if (override) return 'manifest';
  const hints = tool?.annotations;
  return typeof hints?.readOnlyHint === 'boolean' || typeof hints?.destructiveHint === 'boolean' ? 'hint' : 'default';
}

/**
 * How a proxied MCP tool is classed (M6d, your answer 6): `readOnlyHint: true` reads and is never gated; an explicit
 * `destructiveHint: true` is a `delete` gate; anything else, no hints included, is an `approval` gate. The manifest's
 * override wins. `per`: send, publish and delete ask on every call; money and approval once per run.
 */
export function classifyTool(tool: McpToolDescription, override?: McpToolOverride): ToolClass {
  if (override === 'read') return 'read';
  if (override) return { gate: override.gate, per: perOf(override.gate.kind) };
  if (tool.annotations?.readOnlyHint === true) return 'read';
  const kind: GateKind = tool.annotations?.destructiveHint === true ? 'delete' : 'approval';
  return { gate: { kind, label: null, cost: null }, per: perOf(kind) };
}
