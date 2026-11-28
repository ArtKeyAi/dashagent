import { delimiter, join } from 'node:path';
import { NO_DECLARES } from '@dashagent/pipeline';
import { describe, expect, it } from 'vitest';
import { binPath, pipelineLaunch, resolveMcpServers, sessionHooks } from './launch';

const FOLDER = join('C:', 'pipes', 'demo');

describe('resolveMcpServers', () => {
  it('fills ${CLAUDE_PLUGIN_ROOT} anywhere and bound keys in env and headers, and leaves out servers it cannot fill', () => {
    const { servers, problems } = resolveMcpServers(
      [
        { name: 'local', type: 'stdio', command: '${CLAUDE_PLUGIN_ROOT}/run', args: ['${CLAUDE_PLUGIN_ROOT}/server.mjs'], env: { TOKEN: '${API_KEY}', MODE: 'test' } },
        { name: 'remote', type: 'http', url: 'https://example.test/mcp', headers: { Authorization: 'Bearer ${API_KEY}' } },
        { name: 'exposed', type: 'stdio', command: 'node', args: ['--key=${API_KEY}'], env: {} },
        { name: 'unbound', type: 'stdio', command: 'node', args: [], env: { TOKEN: '${OTHER_KEY}' } },
        { name: 'undeclared', type: 'http', url: 'https://example.test', headers: { Authorization: 'Bearer ${STRAY}' } },
        { name: 'Dashagent', type: 'http', url: 'https://example.test', headers: {} },
      ],
      { folder: FOLDER, declared: ['API_KEY', 'OTHER_KEY'], values: { API_KEY: 'secret-1' } },
    );
    expect(servers).toEqual([
      { name: 'local', type: 'stdio', command: `${FOLDER}/run`, args: [`${FOLDER}/server.mjs`], env: { TOKEN: 'secret-1', MODE: 'test' } },
      { name: 'remote', type: 'http', url: 'https://example.test/mcp', headers: { Authorization: 'Bearer secret-1' } },
    ]);
    expect(problems).toEqual([
      `The MCP server "exposed" puts \${API_KEY} in its command or URL, where other programs can read it; use env or headers instead.`,
      `The MCP server "unbound" needs the key OTHER_KEY, which isn't set up.`,
      `The MCP server "undeclared" uses \${STRAY}, which the pipeline doesn't declare under keys.`,
      `The MCP server "Dashagent" can't run: that name is reserved for the app's own tools.`,
    ]);
    expect(problems.join(' ')).not.toContain('secret-1');
    // Names on Object's prototype are names like any other.
    const inherited = resolveMcpServers([{ name: 'x', type: 'stdio', command: 'node', args: ['${constructor}'], env: {} }], { folder: FOLDER, declared: [], values: {} });
    expect(inherited.servers).toEqual([]);
  });
});

describe('pipelineLaunch', () => {
  it('passes only declared, bound keys under their declared names, with bin/ first on PATH', async () => {
    const stored: Record<string, string> = { STORED_A: 'value-a', STORED_B: 'value-b', UNRELATED: 'nope' };
    const keychain = { get: async (name: string) => stored[name] ?? null, set: async () => {}, delete: async () => {} };
    const declares = {
      ...NO_DECLARES,
      keys: [
        { name: 'API_KEY', title: 'API', description: null, required: true },
        { name: 'OPTIONAL_KEY', title: 'Optional', description: null, required: false },
        { name: 'GONE_KEY', title: 'Gone', description: null, required: true },
      ],
      hasBin: true,
    };
    const setup = { version: 1 as const, values: {}, keys: { API_KEY: 'STORED_A', GONE_KEY: 'MISSING', NOT_DECLARED: 'STORED_B' } };
    const { launch, problems } = await pipelineLaunch({ folder: FOLDER, declares, setup, keychain, base: { Path: 'C:\\Windows' } });
    expect(launch.env).toEqual({ API_KEY: 'value-a', PATH: `${join(FOLDER, 'bin')}${delimiter}C:\\Windows` });
    expect(problems).toEqual(["The key GONE_KEY uses MISSING, which isn't in the keychain."]);
  });

  it('passes linked MCP needs under their names with the sign-in bearer, a bundled server over a link, and nothing skipped', async () => {
    const keychain = { get: async (name: string) => (name === 'STORED_A' ? 'value-a' : null), set: async () => {}, delete: async () => {} };
    const need = (name: string, required = true) => ({ name, title: null, why: null, tools: [], required });
    const declares = {
      ...NO_DECLARES,
      keys: [{ name: 'API_KEY', title: 'API', description: null, required: true }],
      mcpServers: [{ name: 'archive', type: 'stdio' as const, command: 'node', args: ['archive.mjs'], env: {} }],
      requirements: { ...NO_DECLARES.requirements, mcp: [need('archive'), need('remote'), need('skipped'), need('unsigned', false), need('unlinked')] },
    };
    const server = (id: string, auth: 'none' | 'oauth') => ({
      id,
      name: `${id}-server`,
      title: null,
      registryName: null,
      addedAt: 0,
      auth,
      transport: { type: 'http' as const, url: `https://${id}.example.test/mcp`, headers: { authorization: { value: 'stale' } } },
    });
    const setup = {
      version: 1 as const,
      values: {},
      keys: { API_KEY: 'STORED_A' },
      mcp: { archive: 'remote', remote: 'remote', skipped: 'remote', unsigned: 'other' },
      skip: ['mcp:skipped', 'key:API_KEY'],
    };
    const { launch, problems } = await pipelineLaunch({
      folder: FOLDER,
      declares,
      setup,
      keychain,
      sharedServers: [server('remote', 'oauth'), server('other', 'oauth')],
      authHeader: async (id) => (id === 'remote' ? 'Bearer token-1' : null),
    });
    expect(launch.mcpServers).toEqual([
      { name: 'archive', type: 'stdio', command: 'node', args: ['archive.mjs'], env: {} },
      { name: 'remote', type: 'http', url: 'https://remote.example.test/mcp', headers: { Authorization: 'Bearer token-1' } },
    ]);
    expect(launch.env).toEqual({});
    expect(problems).toEqual(["The MCP server unlinked isn't connected."]);
  });

  it('puts bin/ alone on PATH when nothing is inherited', () => {
    expect(binPath(FOLDER, {})).toBe(join(FOLDER, 'bin'));
  });
});

describe('sessionHooks', () => {
  it('keeps the matcher groups and fields of command hooks, with the plugin root as a forward-slash path', () => {
    const file = {
      hooks: {
        PreToolUse: [
          { matcher: 'Bash', hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/hooks/check.js"', timeout: 10 }, { type: 'prompt', prompt: 'x' }] },
        ],
        Stop: [{ hooks: [{ type: 'prompt', prompt: 'only a prompt' }] }],
      },
    };
    expect(sessionHooks(file, 'C:\\pipes\\demo')).toEqual({
      PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node "C:/pipes/demo/hooks/check.js"', timeout: 10 }] }],
    });
    expect(sessionHooks({ hooks: { Stop: [] } }, 'C:\\pipes\\demo')).toBeNull();
  });
});
