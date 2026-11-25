import { z } from 'zod';
import {
  AgentEvent,
  AgentId,
  AgentInfo,
  DownloadProgress,
  PermissionMode,
  RequestAnswer,
  Tiers,
  UsageLimits,
} from './agents';
import {
  CompanyBasics,
  KeyInfo,
  KeyName,
  McpServer,
  McpTestResult,
  McpTransport,
  RegistryEntry,
  TerminalLaunch,
  ToolCheck,
  ToolId,
} from './environment';
import type { Contract, EventContract } from './rpc';

/**
 * What the app (Electron main) can ask the orchestrator. Main forwards every method except
 * `system.shutdown` to the UI unchanged, and in M3 the chat calls the same methods.
 */

export const SystemInfo = z.object({
  version: z.string(),
  pid: z.number().int().positive(),
  nodeVersion: z.string(),
  platform: z.string(),
  arch: z.string(),
  uptimeMs: z.number().nonnegative(),
});
export type SystemInfo = z.infer<typeof SystemInfo>;

const none = z.object({});
const agent = z.object({ agentId: AgentId });

export const orchestratorApi = {
  'system.info': { params: none, result: SystemInfo },
  'system.shutdown': { params: none, result: none },

  // Agents and onboarding.
  'agents.list': { params: none, result: z.array(AgentInfo) },
  'agents.scan': { params: none, result: z.array(AgentInfo) },
  /** Opens the agent's official installer in a visible terminal, or downloads the private OpenCode. */
  'agents.install': { params: agent, result: TerminalLaunch },
  /** Opens the agent's own sign-in in a visible terminal. The app never signs in for the user. */
  'agents.signIn': { params: agent, result: TerminalLaunch },
  /** Links a model provider to a stored key (the private OpenCode, or Codex on an API key). A null key disconnects it. */
  'agents.connect': {
    params: z.object({ agentId: AgentId, provider: z.string().min(1), keyName: KeyName.nullable() }),
    result: AgentInfo,
  },
  'agents.setDefault': { params: agent, result: z.array(AgentInfo) },
  'agents.setTiers': { params: z.object({ agentId: AgentId, tiers: Tiers }), result: AgentInfo },
  'agents.usage': { params: agent, result: UsageLimits.nullable() },

  // Test sessions: a fixed, harmless prompt that shows streaming and the permission card.
  'session.start': {
    params: z.object({ agentId: AgentId, mode: PermissionMode, prompt: z.string().min(1).optional() }),
    result: z.object({ sessionId: z.string() }),
  },
  'session.answer': {
    params: z.object({ sessionId: z.string(), requestId: z.string(), answer: RequestAnswer }),
    result: none,
  },
  'session.stop': { params: z.object({ sessionId: z.string() }), result: none },

  // Keys: values go straight to the system keychain and never come back out through the API.
  'keys.list': { params: none, result: z.array(KeyInfo) },
  'keys.set': {
    params: z.object({ name: KeyName, value: z.string().min(1).max(4096), label: z.string().max(200).nullable() }),
    result: KeyInfo,
  },
  'keys.delete': { params: z.object({ name: KeyName }), result: none },

  'company.get': { params: none, result: CompanyBasics },
  'company.set': { params: CompanyBasics, result: CompanyBasics },

  // MCP servers.
  'mcp.list': { params: none, result: z.array(McpServer) },
  'mcp.search': {
    params: z.object({ query: z.string().max(200), cursor: z.string().nullable() }),
    result: z.object({ entries: z.array(RegistryEntry), nextCursor: z.string().nullable() }),
  },
  'mcp.add': {
    params: z.object({
      name: McpServer.shape.name,
      title: z.string().nullable(),
      registryName: z.string().nullable(),
      transport: McpTransport,
    }),
    result: McpServer,
  },
  'mcp.remove': { params: z.object({ id: z.string() }), result: none },
  'mcp.test': { params: z.object({ id: z.string() }), result: McpTestResult },

  // Shared tools.
  'tools.check': { params: none, result: z.array(ToolCheck) },
  'tools.install': { params: z.object({ id: ToolId }), result: TerminalLaunch },
} satisfies Contract;
export type OrchestratorApi = typeof orchestratorApi;

/** What the orchestrator tells the app without being asked. */
export const orchestratorEvents = {
  'agents.changed': z.array(AgentInfo),
  'agents.download': DownloadProgress,
  'session.event': z.object({ sessionId: z.string(), agentId: AgentId, event: AgentEvent }),
} satisfies EventContract;
export type OrchestratorEvents = typeof orchestratorEvents;
