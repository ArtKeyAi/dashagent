import { randomUUID } from 'node:crypto';
import type { McpServer } from '@dashagent/types';
import { BRIDGE_NAME } from '../bridge';
import type { HandlerGroup } from '../handlers';
import type { Keychain } from '../keychain';
import type { SettingsStore } from '../settings';
import { placeholderKeys, testMcpServer } from './mcp-test';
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
  /** True when an HTTP server answers that it needs a sign-in (401 with OAuth metadata). */
  detectSignIn?: (url: string) => Promise<boolean>;
  /** Stops a waiting sign-in and forgets the server's stored one, when it's removed. */
  forget?: (serverId: string) => Promise<void>;
  /** The `Authorization` header of a signed-in `oauth` server, so a test reaches it as agents do. */
  authHeader?: (serverId: string) => Promise<string | null>;
}

/**
 * True when an HTTP URL offers Dashagent's sign-in. A URL that carries a key (a `{{key:NAME}}` placeholder) or isn't
 * http(s) is never probed.
 */
export async function offersSignIn(url: string, detectSignIn?: (url: string) => Promise<boolean>): Promise<boolean> {
  if (!detectSignIn || placeholderKeys(url).length > 0 || !/^https?:\/\//i.test(url)) return false;
  try {
    new URL(url);
  } catch {
    return false;
  }
  return detectSignIn(url).catch(() => false);
}

/** MCP servers: the stored list, the registry browser, a one-off test run, and the sign-in probe. */
export function createMcp(
  settings: SettingsStore,
  keychain: Keychain,
  now: () => number = Date.now,
  { uses, unlink, signedIn, emit, detectSignIn, forget, authHeader }: McpDeps = {},
): HandlerGroup<'mcp.list' | 'mcp.search' | 'mcp.add' | 'mcp.remove' | 'mcp.test' | 'mcp.probe'> {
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
      // An HTTP server that asks for a sign-in is marked `oauth`, so onboarding offers Sign in.
      const asks = !auth && transport.type === 'http' ? await offersSignIn(transport.url, detectSignIn) : false;
      const kind = auth ?? (asks ? 'oauth' : undefined);
      const server: McpServer = { id: randomUUID(), name, title, registryName, transport, addedAt: now(), ...(kind ? { auth: kind } : {}) };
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
      await forget?.(id).catch(() => {});
      await settings.update((current) => ({ ...current, mcpServers: current.mcpServers.filter((server) => server.id !== id) }));
      changed();
      return {};
    },
    'mcp.test': async ({ id }) => {
      const server = settings.get().mcpServers.find((candidate) => candidate.id === id);
      if (!server) throw new Error(`No MCP server has the id ${id}.`);
      const bearer = server.auth === 'oauth' && authHeader ? await authHeader(server.id).catch(() => null) : null;
      const tested =
        bearer && server.transport.type === 'http'
          ? { ...server, transport: { ...server.transport, headers: { ...server.transport.headers, Authorization: { value: bearer } } } }
          : server;
      const result = await testMcpServer(tested, keychain);
      // A failed test of an HTTP server may only mean it wants a sign-in: say so, and remember it as `oauth`.
      if (!result.ok && server.transport.type === 'http' && (await offersSignIn(server.transport.url, detectSignIn))) {
        if (server.auth !== 'oauth') {
          await settings.update((current) => ({ ...current, mcpServers: current.mcpServers.map((item) => (item.id === id ? { ...item, auth: 'oauth' as const } : item)) }));
        }
        changed();
        return { ...result, needsSignIn: true };
      }
      changed();
      return result;
    },
    'mcp.probe': async ({ url }) => ({ signIn: await offersSignIn(url, detectSignIn) }),
  };
}
