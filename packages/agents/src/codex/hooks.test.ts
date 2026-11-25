import { describe, expect, it } from 'vitest';
import { hookFlags, hookState, tomlValue } from './hooks';
import { launchArgs } from './launch';

const hooks = {
  PostToolUse: [
    {
      matcher: 'Write|Edit',
      hooks: [
        { type: 'command', command: 'node "C:/p/hooks/mark.js" PostToolUse', timeout: 30 },
        { type: 'prompt', prompt: 'Not a command' },
      ],
    },
  ],
  PreToolUse: [{ hooks: [{ type: 'command', command: "echo 'it''s'", async: true }] }],
  Notification: [{ hooks: [{ type: 'command', command: 'node notify.js' }] }],
};

describe('Codex hooks', () => {
  it('writes each event Codex knows as inline TOML, command hooks only, keeping exit codes on Windows', () => {
    const { args, count } = hookFlags(hooks, 'win32');
    expect(count).toBe(2);
    expect(args).toEqual([
      '-c',
      `hooks.PostToolUse=[{ matcher = 'Write|Edit', hooks = [{ type = 'command', command = 'node "C:/p/hooks/mark.js" PostToolUse', timeout = 30, commandWindows = 'node "C:/p/hooks/mark.js" PostToolUse; exit $LASTEXITCODE' }] }]`,
      '-c',
      `hooks.PreToolUse=[{ hooks = [{ type = 'command', command = "echo 'it''s'", async = true, commandWindows = "echo 'it''s'; exit $LASTEXITCODE" }] }]`,
    ]);
    expect(hookFlags(hooks, 'darwin').args.join(' ')).not.toContain('commandWindows');
    expect(tomlValue({ 'a.b': 'x\\y\n' })).toBe(`{ 'a.b' = "x\\\\y\\u000a" }`);
  });

  it('trusts the session hooks at the hash Codex reported and turns off every other one', () => {
    const state = hookState([
      { key: 'C:\\<session-flags>\\config.toml:post_tool_use:0:0', source: 'sessionFlags', currentHash: 'sha256:abc', trustStatus: 'untrusted' },
      { key: 'C:\\Users\\u\\.codex\\hooks.json:stop:0:0', source: 'user', currentHash: 'sha256:def', trustStatus: 'trusted' },
      { key: 'managed:0', source: 'mdm', isManaged: true },
    ]);
    expect(state).toBe(
      `hooks.state={ 'C:\\<session-flags>\\config.toml:post_tool_use:0:0' = { trusted_hash = 'sha256:abc' }, 'C:\\Users\\u\\.codex\\hooks.json:stop:0:0' = { enabled = false } }`,
    );
  });

  it('keeps hooks off unless the session brings its own', () => {
    const profile = { home: null, apiKey: null };
    expect(launchArgs(profile, 'win32')).toContain('features.hooks=false');
    const hooked = launchArgs(profile, 'win32', ['-c', 'hooks.Stop=[]']);
    expect(hooked).toContain('features.hooks=true');
    expect(hooked.slice(-2)).toEqual(['-c', 'hooks.Stop=[]']);
  });
});
