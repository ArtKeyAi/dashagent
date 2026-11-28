import { randomUUID } from 'node:crypto';
import type { McpServer } from '@dashagent/types';
import { BRIDGE_NAME } from '../bridge';
import type { HandlerGroup } from '../handlers';
import type { Keychain } from '../keychain';
import type { SettingsStore } from '../settings';
import { testMcpServer } from './mcp-test';
import { searchRegistry } from './registry';

/** A pipeline that links a shared server, and the needs it meets there. */
type McpUse = NonNullable<McpServer['usedBy']>[number];

/** What `mcp.*` gets from the rest of the app. Each is optional: without it, the list leaves that part out. */
export interface McpDeps {
  /** Which pipelines link each server, by server id (from their `setup.json`). */
  uses?: () => Promise<Map<string, McpUse[]>>;
  /** Unlinks a server from every pipeline's setup, before it's removed. */
  unlink?: (serverId: string) => Promise<void>;
  /** Whether a sign-in is stored for an `oauth` server. */
  signedIn?: (serverId: string) => Promise<boolean>;
  /** Sends `mcp.changed` with the list. */
  emit?: (servers: McpServer[]) => void;
}

/** MCP servers: the stored list, the registry browser, and a one-off test run. */
export function createMcp(
  settings: SettingsStore,
  keychain: Keychain,
  now: () => number = Date.now,
  { uses, unlink, signedIn, emit }: McpDeps = {},
): HandlerGroup<'mcp.list' | 'mcp.search' | 'mcp.add' | 'mcp.remove' | 'mcp.test'> {
  /** The stored servers, each with its sign-in state and the pipelines that link it (never saved). */
  async function list(): Promise<McpServer[]> {
    const used = (await uses?.().catch(() => null)) ?? new Map<string, McpUse[]>();
    return Promise.all(
      settings.get().mcpServers.map(async (server) => ({
        ...server,
        ...(server.auth === 'oauth' && signedIn ? { signedIn: await signedIn(server.id).catch(() => false) } : {}),
        ...(uses ? { usedBy: used.get(server.id) ?? [] } : {}),
      })),
    );
  }
  const changed = () => {
    if (emit) void list().then(emit, (error: unknown) => console.error("[orchestrator] Couldn't send the MCP servers:", error));
  };

  return {
    'mcp.list': list,
    'mcp.search': ({ query, cursor }) => searchRegistry(query, cursor),
    'mcp.add': async ({ name, title, registryName, transport, auth }) => {
      // The app's own tools reach agents as the `dashagent` server; another server with that name would pass as them.
      if (name.toLowerCase() === BRIDGE_NAME) throw new Error(`"${BRIDGE_NAME}" is reserved for the app's own tools.`);
      const server: McpServer = { id: randomUUID(), name, title, registryName, transport, addedAt: now(), ...(auth ? { auth } : {}) };
      await settings.update((current) => {
        if (current.mcpServers.some((existing) => existing.name === server.name)) {
          throw new Error(`An MCP server named "${server.name}" already exists.`);
        }
        return { ...current, mcpServers: [...current.mcpServers, server] };
      });
      changed();
      return server;
    },
    'mcp.remove': async ({ id }) => {
      // Pipelines that linked it lose the link first, so none points at a server that's gone. The app confirms first,
      // naming them (`usedBy`).
      await unlink?.(id);
      await settings.update((current) => ({ ...current, mcpServers: current.mcpServers.filter((server) => server.id !== id) }));
      changed();
      return {};
    },
    'mcp.test': async ({ id }) => {
      const server = settings.get().mcpServers.find((candidate) => candidate.id === id);
      if (!server) throw new Error(`No MCP server has the id ${id}.`);
      const result = await testMcpServer(server, keychain);
      changed();
      return result;
    },
  };
}
