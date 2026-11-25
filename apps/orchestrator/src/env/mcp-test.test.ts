import { fileURLToPath } from 'node:url';
import type { McpServer } from '@dashagent/types';
import { afterEach, describe, expect, it } from 'vitest';
import { testMcpServer } from './mcp-test';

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
