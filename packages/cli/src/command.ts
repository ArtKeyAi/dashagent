import type { CommandResult, ExitCode } from './output';

/**
 * One CLI command. Its summary, flags, JSON fields and exit codes are also its documentation: `docs/cli.md` and
 * `--help` are generated from them, so they're written for an agent to read.
 */

export interface Flag {
  type: 'string' | 'boolean';
  /** What it does, one sentence. */
  description: string;
  /** For a string flag: the value's name in help (`<port>`). */
  value?: string;
  multiple?: boolean;
  short?: string;
}

export interface CommandInput {
  /** Arguments after the command's name, flags removed. */
  positionals: string[];
  flags: Record<string, string | boolean | string[] | undefined>;
  json: boolean;
  cwd: string;
}

export interface Command {
  name: string;
  /** One line: what it does. */
  summary: string;
  /** `dashagent validate [folder]` */
  usage: string;
  /** A few sentences an agent needs beyond the summary: what it checks or writes, and what it never does. */
  details: string;
  flags: Record<string, Flag>;
  /** The JSON fields it prints with `--json`, besides `ok` and `command`: `name: meaning`. */
  output: Record<string, string>;
  /** The exit codes it can end with, and what each means for this command. */
  exits: Partial<Record<ExitCode, string>>;
  run(input: CommandInput): Promise<CommandResult>;
}

/** Every command takes these. */
export const COMMON_FLAGS: Record<string, Flag> = {
  json: { type: 'boolean', description: 'Print one JSON object on stdout instead of text.' },
  help: { type: 'boolean', short: 'h', description: 'Show how to use the command.' },
};
