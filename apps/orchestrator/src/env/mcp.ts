import { randomUUID } from 'node:crypto';
import type { McpServer } from '@dashagent/types';
import { BRIDGE_NAME } from '../bridge';
import type { HandlerGroup } from '../handlers';
import type { Keychain } from '../keychain';
import type { SettingsStore } from '../settings';
import { testMcpServer } from './mcp-test';
import { searchRegistry } from './registry';

/** MCP servers: the stored list, the registry browser, and a one-off test run. */
export function createMcp(
  settings: SettingsStore,
  keychain: Keychain,
  now: () => number = Date.now,
): HandlerGroup<'mcp.list' | 'mcp.search' | 'mcp.add' | 'mcp.remove' | 'mcp.test'> {
  return {
    'mcp.list': () => settings.get().mcpServers,
    'mcp.search': ({ query, cursor }) => searchRegistry(query, cursor),
    'mcp.add': async (params) => {
      // The app's own tools reach agents as the `dashagent` server; another server with that name would pass as them.
      if (params.name.toLowerCase() === BRIDGE_NAME) throw new Error(`"${BRIDGE_NAME}" is reserved for the app's own tools.`);
      const server: McpServer = { id: randomUUID(), ...params, addedAt: now() };
      await settings.update((current) => {
        if (current.mcpServers.some((existing) => existing.name === server.name)) {
          throw new Error(`An MCP server named "${server.name}" already exists.`);
        }
        return { ...current, mcpServers: [...current.mcpServers, server] };
      });
      return server;
    },
    'mcp.remove': async ({ id }) => {
      await settings.update((current) => ({ ...current, mcpServers: current.mcpServers.filter((server) => server.id !== id) }));
      return {};
    },
    'mcp.test': ({ id }) => {
      const server = settings.get().mcpServers.find((candidate) => candidate.id === id);
      if (!server) throw new Error(`No MCP server has the id ${id}.`);
      return testMcpServer(server, keychain);
    },
  };
}
