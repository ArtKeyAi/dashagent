/**
 * How every command answers: one JSON object with `--json` (stdout, nothing else on it), plain text otherwise, and an
 * exit code an agent can branch on. The codes are part of the CLI's contract: never renumber them.
 */

export const EXIT = {
  /** Done, nothing wrong. */
  ok: 0,
  /** Ran, and found problems to fix (validate, pack). */
  problems: 1,
  /** Wrong command, flag or argument. */
  usage: 2,
  /** Something outside the suite is missing: no suite found, no browser, a Node too old, a port in use. */
  environment: 3,
  /** Stopped for a person: a gate waits for a click, or publish needs `--yes` from its author. */
  waiting: 4,
} as const;
export type ExitCode = (typeof EXIT)[keyof typeof EXIT];

/** What a command returns: the JSON body (without `ok` and `command`, which are added), its text form, and the code. */
export interface CommandResult {
  code: ExitCode;
  data: Record<string, unknown>;
  text: string;
}

/** A failure that isn't a finding: wrong usage or a missing piece of the environment, with the fix in words. */
export class CliError extends Error {
  constructor(
    readonly code: typeof EXIT.usage | typeof EXIT.environment | typeof EXIT.waiting,
    message: string,
    readonly fix: string | null = null,
  ) {
    super(message);
  }
}

export function print(command: string, result: CommandResult, json: boolean): void {
  if (json) process.stdout.write(`${JSON.stringify({ ok: result.code === EXIT.ok, command, ...result.data })}\n`);
  else if (result.text) process.stdout.write(result.text.endsWith('\n') ? result.text : `${result.text}\n`);
}

export function printError(command: string, error: CliError, json: boolean): void {
  if (json) {
    process.stdout.write(`${JSON.stringify({ ok: false, command, error: { code: error.code, message: error.message, fix: error.fix } })}\n`);
  } else {
    process.stderr.write(`${error.message}${error.fix ? `\n${error.fix}` : ''}\n`);
  }
}
