import { describe, expect, it } from 'vitest';
import { editsInside, effectiveMode, threadParams, threadProblem } from './modes';
import { ThreadReply } from './protocol';

const cwd = 'C:\\Users\\user\\scratch\\Work';

describe('Codex mode mapping', () => {
  it('builds thread params per mode, with the folder\'s trust under both spellings on Windows', () => {
    const manual = threadParams({ cwd, mode: 'manual', model: 'gpt-6-luna', effort: 'low', platform: 'win32' });
    expect(manual).toEqual({
      cwd,
      model: 'gpt-6-luna',
      approvalsReviewer: 'user',
      sandbox: 'workspace-write',
      config: {
        model_reasoning_effort: 'low',
        projects: { [cwd]: { trust_level: 'untrusted' }, [cwd.toLowerCase()]: { trust_level: 'untrusted' } },
      },
    });
    expect(threadParams({ cwd, mode: 'acceptEdits', model: 'm', effort: 'low', platform: 'win32' })).not.toHaveProperty('approvalPolicy');
    // No level chosen: Codex's own default for the model runs.
    expect(threadParams({ cwd, mode: 'manual', model: 'm', effort: null, platform: 'win32' }).config).not.toHaveProperty('model_reasoning_effort');
    const auto = threadParams({ cwd: '/home/user/Work', mode: 'auto', model: 'm', effort: 'low', platform: 'linux' });
    expect(auto).toMatchObject({ approvalPolicy: 'on-request', config: { projects: { '/home/user/Work': { trust_level: 'trusted' } } } });
    expect(Object.keys(auto.config.projects)).toHaveLength(1);
  });

  it('flags a thread Codex started in another mode or sandbox', () => {
    const reply = (approvalPolicy: string, sandbox: object) => ThreadReply.parse({ thread: { id: 't' }, approvalPolicy, sandbox });
    const ws = { type: 'workspaceWrite', excludeTmpdirEnvVar: true };
    expect(threadProblem(reply('untrusted', ws), 'manual', true)).toBeNull();
    // A stale lowercased "trusted" entry on disk beat the override.
    expect(threadProblem(reply('on-request', ws), 'manual', true)).toMatch(/instead of "untrusted"/);
    expect(threadProblem(reply('on-request', ws), 'manual', true, { checkPolicy: false })).toBeNull();
    expect(threadProblem(reply('on-request', { type: 'workspaceWrite', excludeTmpdirEnvVar: false }), 'auto', true)).toMatch(/sandbox/);
    // Without Codex's Windows sandbox, workspace-write comes back as read-only.
    expect(threadProblem(reply('untrusted', { type: 'readOnly' }), 'manual', false)).toBeNull();
    expect(threadProblem(reply('untrusted', { type: 'readOnly' }), 'manual', true)).toMatch(/readOnly/);
  });

  it('accepts edits only when every path stays inside the folder', () => {
    expect(editsInside([`${cwd}\\a.txt`, 'C:\\users\\USER\\scratch\\work\\sub\\b.txt'], cwd, 'win32')).toBe(true);
    expect(editsInside([`${cwd}\\a.txt`, 'C:\\Users\\user\\scratch\\other.txt'], cwd, 'win32')).toBe(false);
    expect(editsInside([cwd], cwd, 'win32')).toBe(false);
    expect(editsInside([], cwd, 'win32')).toBe(false);
    expect(editsInside(['/home/user/work/../x'], '/home/user/work', 'linux')).toBe(false);
  });

  it('falls back to Manual when the sandbox isn\'t ready', () => {
    expect(effectiveMode('auto', false)).toBe('manual');
    expect(effectiveMode('acceptEdits', true)).toBe('acceptEdits');
  });
});
