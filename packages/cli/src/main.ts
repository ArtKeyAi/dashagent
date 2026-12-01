import { parseArgs, type ParseArgsConfig } from 'node:util';
import { COMMON_FLAGS, type Command, type Flag } from './command';
import { COMMANDS } from './commands';
import { CLI_NAME } from './names';
import { CliError, EXIT, print, printError, type CommandResult } from './output';

/**
 * The entry: `dashagent <command> [arguments] [flags]`. Non-interactive: nothing ever waits for input. With `--json`
 * every outcome, an error included, is one JSON object on stdout.
 */

declare const __CLI_VERSION__: string;
export const VERSION = typeof __CLI_VERSION__ === 'string' ? __CLI_VERSION__ : '0.0.0-dev';

const flagLine = (name: string, flag: Flag) => `  --${name}${flag.value ? ` ${flag.value}` : ''}${flag.multiple ? ' (repeatable)' : ''}\n      ${flag.description}`;

function commandHelp(command: Command): CommandResult {
  const flags = { ...command.flags, ...COMMON_FLAGS };
  const text = [
    `${command.usage}`,
    '',
    command.summary,
    '',
    command.details,
    '',
    'Flags:',
    ...Object.entries(flags).map(([name, flag]) => flagLine(name, flag)),
    '',
    'Exit codes:',
    ...Object.entries(command.exits).map(([code, meaning]) => `  ${code}  ${meaning}`),
  ].join('\n');
  return { code: EXIT.ok, data: { usage: command.usage, summary: command.summary, details: command.details, flags, output: command.output, exits: command.exits }, text };
}

function overview(): CommandResult {
  const width = Math.max(...COMMANDS.map((command) => command.name.length));
  const text = [
    `${CLI_NAME} ${VERSION}: build AI Suites with your own coding agent.`,
    '',
    'Commands:',
    ...COMMANDS.map((command) => `  ${command.name.padEnd(width)}  ${command.summary}`),
    '',
    `Every command takes --json (one JSON object on stdout) and --help. "${CLI_NAME} docs" prints all the docs in one file.`,
    'Exit codes: 0 ok, 1 problems found, 2 wrong usage, 3 environment (missing suite, browser or port), 4 waiting for a person.',
  ].join('\n');
  return {
    code: EXIT.ok,
    data: { version: VERSION, commands: COMMANDS.map(({ name, summary, usage }) => ({ name, summary, usage })), exits: EXIT },
    text,
  };
}

function options(command: Command): ParseArgsConfig['options'] {
  const all = { ...command.flags, ...COMMON_FLAGS };
  return Object.fromEntries(
    Object.entries(all).map(([name, flag]) => [name, { type: flag.type, ...(flag.short ? { short: flag.short } : {}), ...(flag.multiple ? { multiple: true } : {}) }]),
  );
}

export async function main(argv: string[]): Promise<number> {
  const json = argv.includes('--json');
  const [name, ...rest] = argv;
  if (!name || name === '--help' || name === '-h' || name === 'help' || (name === '--json' && rest.every((arg) => arg === '--help' || arg === '-h'))) {
    print('help', overview(), json);
    return EXIT.ok;
  }
  if (name === '--version' || name === '-v') {
    print('version', { code: EXIT.ok, data: { version: VERSION }, text: VERSION }, json);
    return EXIT.ok;
  }
  const command = COMMANDS.find((candidate) => candidate.name === name);
  if (!command) {
    printError(name, new CliError(EXIT.usage, `There's no command "${name}".`, `Run "${CLI_NAME} --help" for the list.`), json);
    return EXIT.usage;
  }
  let positionals: string[];
  let flags: Record<string, string | boolean | string[] | undefined>;
  try {
    const parsed = parseArgs({ args: rest, options: options(command), allowPositionals: true, strict: true });
    positionals = parsed.positionals;
    flags = parsed.values as typeof flags;
  } catch (error) {
    printError(command.name, new CliError(EXIT.usage, (error as Error).message, `Run "${CLI_NAME} ${command.name} --help" for its flags.`), json);
    return EXIT.usage;
  }
  if (flags['help']) {
    print(command.name, commandHelp(command), json);
    return EXIT.ok;
  }
  try {
    const result = await command.run({ positionals, flags, json, cwd: process.cwd() });
    print(command.name, result, json);
    return result.code;
  } catch (error) {
    if (error instanceof CliError) {
      printError(command.name, error, json);
      return error.code;
    }
    const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
    printError(command.name, new CliError(EXIT.environment, `${CLI_NAME} ${command.name} failed unexpectedly: ${message}`, 'This is a bug in the CLI; the message above says where.'), json);
    return EXIT.environment;
  }
}
