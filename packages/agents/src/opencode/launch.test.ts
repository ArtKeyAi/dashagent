import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isSupportedVersion, parseVersion, providerKeyEnv, resolveUserBinary, serverEnv, sessionConfig, shellEnv } from './launch';
import { modeRules, NO_SUBAGENTS } from './modes';
import { createSseParser } from './protocol';

const base = { PATH: 'C:\\Windows', SystemRoot: 'C:\\Windows', XDG_DATA_HOME: 'D:\\mine', CLAUDECODE: '1', OPENCODE_CONFIG_CONTENT: '{}' };

describe('OpenCode launch', () => {
  it('maps each mode to session rules and keeps the agent\'s denies last', () => {
    const deny = { action: 'browser', resource: '*', effect: 'deny' as const };
    const manual = modeRules('manual', [deny]);
    expect(manual[0]).toEqual({ action: '*', resource: '*', effect: 'ask' });
    expect(manual).not.toContainEqual({ action: 'edit', resource: '*', effect: 'allow' });
    expect(manual.at(-1)).toEqual(deny);
    expect(modeRules('acceptEdits').at(-1)).toEqual({ action: 'edit', resource: '*', effect: 'allow' });
    expect(modeRules('auto', [deny])).toEqual([
      { action: '*', resource: '*', effect: 'allow' },
      { action: 'external_directory', resource: '*', effect: 'ask' },
      deny,
    ]);
    // Without native subagents, the deny comes after the mode's allow, so it wins (M5b).
    expect(modeRules('acceptEdits', [deny, NO_SUBAGENTS]).at(-1)).toEqual({ action: 'subagent', resource: '*', effect: 'deny' });
  });

  it('maps provider keys to the variables OpenCode reads and drops unknown providers', () => {
    expect(providerKeyEnv({ openrouter: 'k1', zai: 'k2', openai: 'k3', mystery: 'k4' })).toEqual({
      OPENROUTER_API_KEY: 'k1',
      ZHIPU_API_KEY: 'k2',
      OPENAI_API_KEY: 'k3',
    });
  });

  it('keeps the user\'s data folder on the user profile and seals every folder on the private one', () => {
    const common = { dataDir: 'C:\\app', configDir: 'C:\\app\\run\\1', cwd: 'C:\\work', secrets: {}, platform: 'win32' as const, base };
    const user = serverEnv({ ...common, source: 'user' });
    expect(user['XDG_DATA_HOME']).toBe('D:\\mine');
    expect(user).toMatchObject({ OPENCODE_CONFIG_DIR: 'C:\\app\\run\\1', OPENCODE_DISABLE_PROJECT_CONFIG: '1', OPENCODE_DISABLE_CLAUDE_CODE: '1', OPENCODE_DISABLE_AUTOUPDATE: '1', PWD: 'C:\\work' });
    expect(user['OPENCODE_TEST_HOME']).toBeDefined();
    expect(user['CLAUDECODE']).toBeUndefined();
    expect(user['OPENCODE_CONFIG_CONTENT']).toBeUndefined();
    const sealed = serverEnv({ ...common, source: 'private', secrets: { OPENROUTER_API_KEY: 'k' } });
    expect(sealed['XDG_DATA_HOME']).toBe(join('C:\\app', 'opencode', 'p', 'data'));
    expect(sealed).toMatchObject({ OPENCODE_DISABLE_MODELS_FETCH: '1', OPENCODE_DISABLE_FREE_MODELS: '1', OPENROUTER_API_KEY: 'k' });
    expect(sealed['ProgramData']).toBe(join('C:\\app', 'opencode', 'p', 'pd'));
  });

  it('builds the shell environment without secrets or the server password', () => {
    expect(shellEnv({ PATH: 'x', openrouter_api_key: 'k', OPENCODE_PASSWORD: 'p', DASHAGENT_MCP_0_0: 'v' }, ['OPENROUTER_API_KEY', 'DASHAGENT_MCP_0_0'])).toEqual({ PATH: 'x' });
  });

  it('writes MCP values as env references, pins PowerShell on Windows and denies the claude-agent provider', () => {
    const { config, secrets } = sessionConfig(
      [
        { name: 'files', type: 'stdio', command: 'npx', args: ['-y', 'server'], env: { TOKEN: 'secret-1' } },
        { name: 'web', type: 'http', url: 'https://example.test/mcp', headers: { Authorization: 'Bearer secret-2' } },
      ],
      'win32',
      'C:\\Windows',
    );
    expect(JSON.stringify(config)).not.toMatch(/secret-/);
    expect(secrets).toEqual({ DASHAGENT_MCP_0_0: 'secret-1', DASHAGENT_MCP_1_0: 'Bearer secret-2' });
    expect(config).toEqual({
      shell: join('C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      policies: [{ action: 'provider.use', resource: 'claude-agent', effect: 'deny' }],
      mcp: {
        servers: {
          files: { type: 'local', command: ['npx', '-y', 'server'], environment: { TOKEN: '{env:DASHAGENT_MCP_0_0}' } },
          web: { type: 'remote', url: 'https://example.test/mcp', oauth: false, headers: { Authorization: '{env:DASHAGENT_MCP_1_0}' } },
        },
      },
    });
    expect(sessionConfig([], 'linux').config).toEqual({ policies: [{ action: 'provider.use', resource: 'claude-agent', effect: 'deny' }] });
  });

  it('resolves a Bun shim to the real binary through its .bunx file', () => {
    // The layout seen live: `<home>\.bun\bin\opencode.exe` runs `<home>\node_modules\@opencode\cli\bin\opencode.exe`.
    const home = mkdtempSync(join(tmpdir(), 'oc-shim-'));
    const shims = join(home, '.bun', 'bin');
    mkdirSync(shims, { recursive: true });
    mkdirSync(join(home, 'node_modules', '@opencode', 'cli', 'bin'), { recursive: true });
    const real = join(home, 'node_modules', '@opencode', 'cli', 'bin', 'opencode.exe');
    writeFileSync(real, '');
    writeFileSync(join(shims, 'opencode.exe'), '');
    writeFileSync(join(shims, 'opencode.bunx'), Buffer.concat([Buffer.from('..\\node_modules\\@opencode\\cli\\bin\\opencode.exe"', 'utf16le'), Buffer.from([0, 0, 0x30, 0xab])]));
    // On POSIX the path separators differ, so only Windows resolves the shim.
    expect(resolveUserBinary(join(shims, 'opencode.exe'), 'win32')).toBe(process.platform === 'win32' ? real : null);
  });

  it('accepts only OpenCode 2.x, whose server API this adapter speaks', () => {
    expect(parseVersion('opencode v2.3.2\n')).toBe('2.3.2');
    expect(isSupportedVersion('2.3.2')).toBe(true);
    expect(isSupportedVersion('1.19.6')).toBe(false);
    expect(isSupportedVersion(null)).toBe(false);
  });

  it('splits a server-sent-events stream across chunks and CRLF line ends', () => {
    const parse = createSseParser();
    expect(parse('data: {"a":1}\r\n\r\ndata: {"b"')).toEqual(['{"a":1}']);
    expect(parse(':2}\n\nevent: x\ndata: {"c":\ndata: 3}\n\n')).toEqual(['{"b":2}', '{"c":\n3}']);
  });
});
