import type { Contract } from '@dashagent/types';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createBridge } from './server';
import { callTool, contractTools, listTools } from './tools';

const contract = {
  'notes.list': { params: z.object({}), result: z.array(z.string()) },
  'notes.add': {
    params: z.object({ text: z.string().min(1), folder: z.union([z.literal('inbox'), z.string().regex(/^[a-z]{3}$/)]), tag: z.string().nullable() }),
    result: z.object({ id: z.string() }),
  },
} satisfies Contract;

const entries = [
  { method: 'notes.list', description: 'Lists the notes.' },
  { method: 'notes.add', description: 'Adds a note.' },
] as const;

describe('contract tools', () => {
  it('lists one tool per method and calls it with checked arguments', async () => {
    const seen: unknown[] = [];
    const tools = contractTools(contract, entries, async (method, params) => {
      seen.push({ method, params });
      return { id: 'n1' };
    });

    expect(listTools(tools)).toEqual([
      { name: 'notes_list', description: 'Lists the notes.', inputSchema: { type: 'object', properties: {} } },
      {
        name: 'notes_add',
        description: 'Adds a note.',
        inputSchema: {
          type: 'object',
          properties: {
            text: { type: 'string', minLength: 1 },
            folder: { anyOf: [{ type: 'string', const: 'inbox' }, { type: 'string', pattern: '^[a-z]{3}$' }] },
            tag: { type: ['string', 'null'] },
          },
          required: ['text', 'folder', 'tag'],
        },
      },
    ]);

    const signal = new AbortController().signal;
    const ok = await callTool(tools, 'notes_add', { text: 'hi', folder: 'inbox', tag: null }, signal);
    expect(ok).toEqual({ content: [{ type: 'text', text: '{"id":"n1"}' }] });
    expect(seen).toEqual([{ method: 'notes.add', params: { text: 'hi', folder: 'inbox', tag: null } }]);

    const bad = await callTool(tools, 'notes_add', { text: '', folder: 'inbox' }, signal);
    expect(bad.isError).toBe(true);
    expect(bad.content[0]?.text).toMatch(/^Invalid arguments for notes_add:/);
    expect(seen).toHaveLength(1);
  });
});

describe('bridge server', () => {
  it('serves a session its tools by token, and refuses a revoked one', async () => {
    const bridge = await createBridge();
    const tools = contractTools(contract, entries, async () => ['first note']);
    const access = bridge.open({ label: 'test', tools });
    const { url, headers } = access.launch as { url: string; headers: Record<string, string> };
    const connect = async (requestHeaders: Record<string, string>) => {
      const client = new Client({ name: 'test', version: '0' });
      await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: requestHeaders } }));
      return client;
    };
    try {
      const client = await connect(headers);
      expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(['notes_list', 'notes_add']);
      expect(await client.callTool({ name: 'notes_list', arguments: {} })).toEqual({ content: [{ type: 'text', text: '["first note"]' }] });
      await client.close();

      await expect(connect({ Authorization: 'Bearer wrong' })).rejects.toThrow(/no access/);
      access.close();
      await expect(connect(headers)).rejects.toThrow(/no access/);
    } finally {
      await bridge.stop();
    }
  });
});
