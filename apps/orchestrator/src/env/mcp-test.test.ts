import { fileURLToPath } from 'node:url';
import type { McpServer } from '@dashagent/types';
import { afterEach, describe, expect, it } from 'vitest';
import { resolveServer, testMcpServer } from './mcp-test';

const fixture = fileURLToPath(new URL('./fixtures/echo-server.mjs', import.meta.url));

afterEach(() => {
  delete process.env['FIXTURE_LEAK'];
});

describe('testMcpServer', () => {
  it('starts a stdio server with its bound values and nothing else, and lists its tools', async () => {
    process.env['FIXTURE_LEAK'] = 'from the parent';
    const server: McpServer = {
      id: 'fixture',
      name: 'fixture',
      title: null,
      registryName: null,
      addedAt: 0,
      transport: {
        type: 'stdio',
        command: process.execPath,
        args: [fixture],
        env: { FIXTURE_TOKEN: { key: 'FIXTURE_TOKEN' }, FIXTURE_MODE: { value: 'plain' } },
      },
    };
    const keychain = {
      get: async (name: string) => (name === 'FIXTURE_TOKEN' ? 'from the keychain' : null),
      set: async () => {},
      delete: async () => {},
    };

    const result = await testMcpServer(server, keychain);

    expect(result).toMatchObject({
      ok: true,
      error: null,
      tools: [
        { name: 'token', description: 'from the keychain' },
        { name: 'mode', description: 'plain' },
        { name: 'leak', description: 'none' },
      ],
    });
  }, 20_000);
});

describe('resolveServer', () => {
  const server = (transport: McpServer['transport']): McpServer => ({ id: 's', name: 'search', title: null, registryName: null, addedAt: 0, transport });
  const stored: Record<string, string> = { ARG_KEY: 'arg-$&-0123', URL_KEY: 'a b&c/d', PATH_KEY: 'p4th' };
  const keychain = { get: async (name: string) => stored[name] ?? null, set: async () => {}, delete: async () => {} };

  it('puts stored keys in placeholders: as they are in arguments, encoded in a URL, and refuses a key that is not stored', async () => {
    const stdio = await resolveServer(server({ type: 'stdio', command: 'npx', args: ['-y', 'pkg', '--token', '{{key:ARG_KEY}}', '--k={{key:ARG_KEY}}'], env: {} }), keychain);
    expect(stdio).toMatchObject({ type: 'stdio', args: ['-y', 'pkg', '--token', 'arg-$&-0123', '--k=arg-$&-0123'] });
    const http = await resolveServer(server({ type: 'http', url: 'https://search.test/{{key:PATH_KEY}}/mcp?key={{key:URL_KEY}}&mode=fast', headers: {} }), keychain);
    expect(http).toMatchObject({ type: 'http', url: 'https://search.test/p4th/mcp?key=a%20b%26c%2Fd&mode=fast' });
    await expect(resolveServer(server({ type: 'http', url: 'https://search.test/mcp?key={{key:NOT_STORED}}', headers: {} }), keychain)).rejects.toThrow(
      "The key NOT_STORED isn't stored.",
    );
  });
});
