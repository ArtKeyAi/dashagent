import { readFileSync } from 'node:fs';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { childEnv, killAll, readLines, spawnAgent } from './process';

describe('childEnv', () => {
  it('keeps only allowed names, drops our own session variables, and lets set values win', () => {
    const env = childEnv({
      base: {
        Path: 'C:\\bin',
        USERPROFILE: 'C:\\Users\\user',
        LC_ALL: 'C',
        CLAUDECODE: '1',
        CLAUDE_CODE_ENTRYPOINT: 'desktop',
        ANTHROPIC_BASE_URL: 'http://proxy',
        OPENROUTER_API_KEY: 'stray',
        CODEX_HOME: 'C:\\codex',
      },
      allow: ['codex_home'],
      set: { openrouter_api_key: 'declared' },
    });
    expect(env).toEqual({
      Path: 'C:\\bin',
      USERPROFILE: 'C:\\Users\\user',
      LC_ALL: 'C',
      CODEX_HOME: 'C:\\codex',
      openrouter_api_key: 'declared',
    });
  });
});

describe('readLines', () => {
  it('splits chunks into lines, handles CRLF, and flushes the last line on end', async () => {
    const stream = new PassThrough();
    const lines: string[] = [];
    readLines(stream, (line) => lines.push(line));
    const ended = new Promise<void>((resolve) => stream.on('end', () => resolve()));
    stream.write('{"a":1}\r\n{"b"');
    stream.write(':2}\n\n');
    stream.end('{"c":3}');
    await ended;
    expect(lines).toEqual(['{"a":1}', '{"b":2}', '{"c":3}']);
  });
});

/** Running, not just listed: a killed process nobody reaped (a container's init may not) is a zombie, and gone. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    return stat.slice(stat.lastIndexOf(')') + 2)[0] !== 'Z';
  } catch {
    return true;
  }
}

describe('killAll', () => {
  it('ends every agent process still running, with what each one started', async () => {
    const script = [
      "const c = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });",
      'console.log(c.pid);',
      'setInterval(() => {}, 1000);',
    ].join(' ');
    const child = spawnAgent(process.execPath, ['-e', script], { cwd: process.cwd(), env: childEnv() });
    const grandchild = await new Promise<number>((resolve) => readLines(child.stdout, (line) => resolve(Number(line))));
    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
    expect(alive(grandchild)).toBe(true);

    killAll();
    await exited;
    await expect.poll(() => alive(grandchild)).toBe(false);
  });
});
