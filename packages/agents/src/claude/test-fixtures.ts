import { readFileSync } from 'node:fs';

/**
 * Test helper for the scrubbed transcripts in `fixtures/`, recorded live on Claude Code 2.1.332
 * (M2 spike). Each line is `{"dir":"in"|"out","msg":…}`: `in` is what was written to the CLI, `out` one stdout line.
 */
export interface FixtureLine {
  dir: 'in' | 'out';
  msg: Record<string, unknown>;
}

export function readFixture(name: string): FixtureLine[] {
  return readFileSync(new URL(`./fixtures/${name}.jsonl`, import.meta.url), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as FixtureLine);
}

/** The CLI's stdout lines, as the driver would read them. */
export function stdoutLines(name: string): string[] {
  return readFixture(name)
    .filter((line) => line.dir === 'out')
    .map((line) => JSON.stringify(line.msg));
}
