import type { CapabilityInfo } from '@dashagent/types';
import type { Suite } from '../load';
import type { McpToolDescription } from './tools';

/**
 * Everything a suite's runs can do that may be gated: subagents, actions, and its MCP servers' tools (`tools`, by
 * server, when listed). Filled by task 3.
 */
export function capabilities(suite: Suite, tools?: Record<string, McpToolDescription[]>): CapabilityInfo[] {
  void suite;
  void tools;
  throw new Error('not implemented (M6d task 3)');
}
