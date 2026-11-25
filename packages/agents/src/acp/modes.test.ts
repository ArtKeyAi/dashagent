import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { agyDirs, antigravityAgent } from './antigravity';
import { autoAllows } from './modes';
import { isInside, normalizePath, normalizeText } from './paths';

const CWD = 'C:\\Users\\user\\work';
const inside = `${CWD}\\notes.txt`;
const outside = 'C:\\Users\\user\\other\\notes.txt';

describe('paths', () => {
  it('reads all three Windows spellings as one path', () => {
    for (const spelling of ['C:\\Users\\user\\work\\notes.txt', 'C:/Users/user/work/notes.txt', '/C:/Users/user/work/notes.txt', 'notes.txt']) {
      expect(normalizePath(spelling, CWD, 'win32')).toBe(inside);
    }
    expect(normalizeText('File /C:/Users/user/work/notes.txt', 'win32')).toBe('File C:\\Users\\user\\work\\notes.txt');
  });

  it('checks folders without case on Windows and with it elsewhere', () => {
    expect(isInside('c:\\users\\USER\\work\\a\\b.txt', CWD, 'win32')).toBe(true);
    expect(isInside('C:\\Users\\user\\workshop\\a.txt', CWD, 'win32')).toBe(false);
    expect(isInside('/home/u/Work/a.txt', '/home/u/work', 'linux')).toBe(false);
  });
});

describe('mode rules', () => {
  const allows = (mode: 'manual' | 'acceptEdits' | 'auto', kind: 'read' | 'edit' | 'execute', paths: string[]) =>
    autoAllows(mode, { kind, paths }, CWD, 'win32');

  it('allows only in-folder reads in Manual', () => {
    expect(allows('manual', 'read', [inside])).toBe(true);
    expect(allows('manual', 'edit', [inside])).toBe(false);
    expect(allows('manual', 'read', [outside])).toBe(false);
  });

  it('also allows in-folder edits in Accept edits and Auto, never commands or outside paths', () => {
    for (const mode of ['acceptEdits', 'auto'] as const) {
      expect(allows(mode, 'edit', [inside])).toBe(true);
      expect(allows(mode, 'edit', [inside, outside])).toBe(false);
      expect(allows(mode, 'execute', [])).toBe(false);
      expect(allows(mode, 'read', [])).toBe(false);
    }
  });
});

describe('Antigravity launch profiles', () => {
  const root = mkdtempSync(join(tmpdir(), 'acp-modes-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('runs Manual and Accept edits on the strict profile and Auto on its own', async () => {
    const dirs = agyDirs(root);
    const agent = antigravityAgent(dirs);
    const manual = await agent.launch('manual', {});
    const auto = await agent.launch('auto', {});
    expect(manual.args).toEqual(['acp', '--gemini-dir', dirs.gemini]);
    expect(auto.args).toEqual(['acp', '--gemini-dir', dirs.gemini, '--cli_dir_name', 'auto']);
    expect(JSON.parse(readFileSync(join(dirs.gemini, 'antigravity-cli', 'settings.json'), 'utf8'))).toEqual({ toolPermission: 'strict' });
    expect(existsSync(join(dirs.gemini, 'antigravity-cli', 'auto', 'settings.json'))).toBe(false);
    expect(manual.env['AGY_CLI_DISABLE_AUTO_UPDATE']).toBe('true');
    expect([agent.sessionMode('manual'), agent.sessionMode('acceptEdits'), agent.sessionMode('auto')]).toEqual(['default', 'default', 'auto']);
    expect([agent.sameProcess('manual', 'acceptEdits'), agent.sameProcess('acceptEdits', 'auto')]).toEqual([true, false]);
  });
});
