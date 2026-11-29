import { z } from 'zod';
import { GateSpec, SuiteId } from './suites';
import type { Contract } from './rpc';

/**
 * Capabilities (M6d): everything a suite's runs can do that may be gated, with where its gate comes from: subagents,
 * actions, and the tools of its MCP servers (classed by the server's own hints unless the manifest overrides them).
 */

export const CapabilityInfo = z.object({
  /** `agent:<name>`, `action:<name>` or `mcp:<server>/<tool>`. */
  id: z.string(),
  kind: z.enum(['agent', 'action', 'tool']),
  title: z.string(),
  gate: GateSpec.nullable(),
  /** How often its gate asks: once per run, or on every call. Null when ungated. */
  per: z.enum(['run', 'call']).nullable(),
  /** Where the gate comes from: the manifest, the tool's own hints, or the default for a tool with none. */
  source: z.enum(['manifest', 'hint', 'default']),
  /** Keys only it gets, after its gate. */
  reservedKeys: z.array(z.string()),
  /** An action's `quick: true`. */
  quick: z.boolean().optional(),
});
export type CapabilityInfo = z.infer<typeof CapabilityInfo>;

export const capabilitiesApi = {
  'suites.capabilities': { params: z.object({ suiteId: SuiteId }), result: z.array(CapabilityInfo) },
} satisfies Contract;
export type CapabilitiesApi = typeof capabilitiesApi;
