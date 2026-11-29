import type { Contract, MethodName } from '@dashagent/types';
import { z } from 'zod';

/** The tool layer of the bridge: what a session's agent can list and call. No network here. */

export type JsonSchema = Record<string, unknown>;

export interface BridgeTool {
  name: string;
  description: string;
  /** A JSON Schema with `type: "object"`, as MCP requires. */
  inputSchema: JsonSchema;
  /**
   * Runs one call. A thrown error goes back to the agent as a tool error with its message.
   * `signal` aborts when this call stops waiting: the agent dropped it (stopped, or hit its own tool timeout) or the
   * session's bridge access was closed. It doesn't mean the work behind the call must be cancelled.
   * Agents cut a call off after about 3 minutes (Antigravity) or 5 silent minutes (Claude Code), so a tool that waits
   * on a person or a step should answer "still waiting, call again" before then (see `docs/milestones/m3/bridge.md`).
   */
  run(args: Record<string, unknown>, signal: AbortSignal): Promise<unknown>;
  /** M6d, proxied tools: the upstream's title and hints, listed as they are. */
  title?: string;
  annotations?: Record<string, unknown>;
  /** M6d, proxied tools: `run` returns an MCP `tools/call` result, passed on as it is (content, structured content, isError). */
  raw?: boolean;
}

/** What `tools/list` returns for one tool. */
export interface ListedTool {
  name: string;
  title?: string;
  description: string;
  inputSchema: JsonSchema;
  annotations?: Record<string, unknown>;
}

/** An MCP `tools/call` result. */
export interface ToolResult {
  [key: string]: unknown;
  content: { type: 'text'; text: string }[];
  isError?: boolean;
}

/** A tool's input schema from a zod schema: the input side, so defaults and transforms read as callers send them. */
export function inputSchema(schema: z.ZodType): JsonSchema {
  const { $schema: _, ...json } = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as JsonSchema;
  if (json['type'] !== 'object') throw new Error('A bridge tool takes an object of named arguments.');
  return json;
}

/**
 * `suites.list` becomes `suites_list`, `agents.signIn` `agents_sign_in`: agents allow only letters, digits, `_`
 * and `-` in tool names, and lower case keeps the names each agent builds from them (see `agents.ts`) predictable.
 */
export const toolName = (method: string) => method.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replaceAll('.', '_').toLowerCase();

export interface ToolEntry<C extends Contract> {
  method: MethodName<C>;
  description: string;
}

/**
 * One tool per entry over a typed contract. The handler checks the arguments with the method's own
 * params schema, then hands them to `call`, which runs the method the way the app would.
 */
export function contractTools<C extends Contract>(
  contract: C,
  entries: readonly ToolEntry<C>[],
  call: (method: MethodName<C>, params: unknown) => Promise<unknown>,
): BridgeTool[] {
  return entries.map(({ method, description }) => {
    const params = contract[method]!.params;
    return {
      name: toolName(method),
      description,
      inputSchema: inputSchema(params),
      async run(args) {
        const parsed = params.safeParse(args);
        if (!parsed.success) throw new Error(`Invalid arguments for ${toolName(method)}:\n${z.prettifyError(parsed.error)}`);
        return call(method, parsed.data);
      },
    };
  });
}

export const listTools = (tools: readonly BridgeTool[]): ListedTool[] =>
  tools.map(({ name, title, description, inputSchema: schema, annotations }) => ({
    name,
    ...(title ? { title } : {}),
    description,
    inputSchema: schema,
    ...(annotations ? { annotations } : {}),
  }));

const text = (value: unknown): string => (typeof value === 'string' ? value : (JSON.stringify(value) ?? 'null'));
const failure = (message: string): ToolResult => ({ content: [{ type: 'text', text: message }], isError: true });

/** Runs one call. Never throws: an unknown tool, bad arguments or a failing handler become a tool error. */
export async function callTool(tools: readonly BridgeTool[], name: string, args: unknown, signal: AbortSignal): Promise<ToolResult> {
  const tool = tools.find((candidate) => candidate.name === name);
  if (!tool) return failure(`There is no tool named ${name}.`);
  const input = args ?? {};
  if (typeof input !== 'object' || Array.isArray(input)) return failure(`${name} takes an object of named arguments.`);
  try {
    const result = await tool.run(input as Record<string, unknown>, signal);
    if (tool.raw) return result as ToolResult;
    return { content: [{ type: 'text', text: text(result) }] };
  } catch (error) {
    if (signal.aborted) return failure(`${name} was cancelled.`);
    return failure(error instanceof Error ? error.message : String(error));
  }
}
