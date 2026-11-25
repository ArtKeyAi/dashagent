import { describe, expect, it } from 'vitest';
import { claudeEnv, launchArgs } from './launch';
import { cliMode, modeProblem } from './modes';
import type { InitModel } from './account';

describe('Claude Code launch', () => {
  it('maps Manual, Accept edits and Auto to default, acceptEdits and auto', () => {
    expect([cliMode('manual'), cliMode('acceptEdits'), cliMode('auto')]).toEqual(['default', 'acceptEdits', 'auto']);
  });

  it('refuses Auto on a model the CLI says lacks it, and allows models it does not know', () => {
    const models: InitModel[] = [
      { value: 'default', resolvedModel: 'claude-opus-5-5', supportsAutoMode: true },
      { value: 'haiku', resolvedModel: 'claude-haiku-5-5', displayName: 'Haiku 5.5', supportsAutoMode: true },
      { value: 'claude-haiku-4-5-20251001', displayName: 'Haiku 4.5' },
    ];
    expect(modeProblem('auto', 'claude-haiku-4-5-20251001', models)).toContain('Haiku 4.5');
    expect(modeProblem('auto', 'haiku', models)).toBeNull();
    expect(modeProblem('auto', null, models)).toBeNull();
    expect(modeProblem('auto', 'some-new-model', models)).toBeNull();
    expect(modeProblem('manual', 'claude-haiku-4-5-20251001', models)).toBeNull();
  });

  it('isolates the session, sets model and mode, resumes, and passes only the session MCP servers', () => {
    const args = launchArgs({
      mode: 'acceptEdits',
      model: 'haiku',
      resumeId: 'abc',
      mcpServers: [
        { name: 'files', type: 'stdio', command: 'node', args: ['server.js'], env: { TOKEN: 't' } },
        { name: 'web', type: 'http', url: 'https://example.com/mcp', headers: {} },
      ],
    });
    const after = (flag: string) => args[args.indexOf(flag) + 1];
    expect(args.slice(0, 2)).toEqual(['-p', '--input-format']);
    expect(after('--setting-sources')).toBe('');
    expect(args).toContain('--strict-mcp-config');
    expect(after('--permission-prompt-tool')).toBe('stdio');
    expect(after('--permission-mode')).toBe('acceptEdits');
    expect(after('--model')).toBe('haiku');
    expect(after('--resume')).toBe('abc');
    expect(JSON.parse(after('--mcp-config') ?? '')).toEqual({
      mcpServers: {
        files: { type: 'stdio', command: 'node', args: ['server.js'], env: { TOKEN: 't' } },
        web: { type: 'http', url: 'https://example.com/mcp', headers: {} },
      },
    });
    expect(launchArgs({ mode: 'manual', model: null })).not.toContain('--model');
  });

  it('keeps the user\'s CLAUDE_CONFIG_DIR but no other Claude or Anthropic variable', () => {
    const env = claudeEnv({}, {
      Path: 'C:\\bin',
      CLAUDE_CONFIG_DIR: 'D:\\claude',
      CLAUDECODE: '1',
      CLAUDE_CODE_ENTRYPOINT: 'desktop',
      CLAUDE_EFFORT: 'high',
      ANTHROPIC_BASE_URL: 'http://proxy',
      USE_STAGING_OAUTH: '1',
    });
    expect(env).toEqual({ Path: 'C:\\bin', CLAUDE_CONFIG_DIR: 'D:\\claude' });
  });
});
