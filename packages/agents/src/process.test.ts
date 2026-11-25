import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { childEnv, readLines } from './process';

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
