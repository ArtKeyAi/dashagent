import { z } from 'zod';
import { GateSpec, InputField, InputValues, RecordLink, RunInfo, SuiteId } from './suites';
import type { Contract } from './rpc';

/**
 * Actions (M6d): typed, declared work with no LLM, shared by the dashboard, the agents and schedules. An action runs a
 * file from the suite folder or calls one MCP tool. A quick one returns inline and leaves no trace; a tracked one is a
 * run of kind `action`, with a checkpoint, gates and a History entry.
 */

export const ActionInfo = z.object({
  name: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  kind: z.enum(['script', 'mcp']),
  inputs: z.array(InputField),
  quick: z.boolean(),
  gate: GateSpec.nullable(),
  /** Keys it can't run without (`needs`), by name. */
  needs: z.array(z.string()).optional(),
  /** An MCP action's server and tool. */
  server: z.string().optional(),
  tool: z.string().optional(),
});
export type ActionInfo = z.infer<typeof ActionInfo>;

/** What running an action gives: a quick action's output inline, or a tracked action's run. */
export const ActionResult = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('quick'),
    ok: z.boolean(),
    /** Its `RESULT:` line, if any. */
    summary: z.string().nullable(),
    /** Its JSON output (`HALFDESK_OUTPUT`, or the whole of stdout), or an MCP tool's structured content. */
    output: z.unknown(),
    /** Record changes it made. */
    records: z.number().int().nonnegative(),
    error: z.string().nullable(),
  }),
  z.object({ kind: z.literal('run'), run: RunInfo }),
]);
export type ActionResult = z.infer<typeof ActionResult>;

/** Who starts an action: your click (`user`, also every dashboard call), an agent's tool call, or a schedule. */
export const ActionOrigin = z.enum(['user', 'agent', 'schedule']);
export type ActionOrigin = z.infer<typeof ActionOrigin>;

export const actionsApi = {
  'actions.list': { params: z.object({ suiteId: SuiteId }), result: z.array(ActionInfo) },
  'actions.run': {
    params: z.object({
      suiteId: SuiteId,
      name: z.string().min(1).max(40),
      inputs: InputValues,
      /** The data row the action was started from; its fields fill `{{record.<field>}}`. */
      record: RecordLink.optional(),
      origin: ActionOrigin.optional(),
    }),
    result: ActionResult,
  },
} satisfies Contract;
export type ActionsApi = typeof actionsApi;
