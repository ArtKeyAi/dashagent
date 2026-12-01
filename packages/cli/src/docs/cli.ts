import { COMMON_FLAGS, type Command, type Flag } from '../command';
import { CLI_NAME } from '../names';
import { EXIT } from '../output';
import { CHECKS, problemLine } from '../problems';

/** `docs/cli.md`: every command from the command table, after what every command shares. */

/** What each exit code means for every command (`output.ts`); each command's own meanings are listed with it. */
const EXIT_MEANINGS: Record<keyof typeof EXIT, string> = {
  ok: 'done, nothing wrong.',
  problems: 'it ran and found problems to fix (validate, pack).',
  usage: 'a wrong command, flag or argument.',
  environment: 'something outside the suite is missing: no suite found, no browser, a Node too old, a port in use.',
  waiting: 'stopped for a person: a gate waits for a click, or publish needs `--yes` from its author.',
};

const flagName = (name: string, flag: Flag) => `\`--${name}${flag.value ? ` ${flag.value}` : ''}\`${flag.short ? ` (\`-${flag.short}\`)` : ''}`;
const flagLine = (name: string, flag: Flag) => `- ${flagName(name, flag)}${flag.multiple ? ', repeatable' : ''}: ${flag.description}`;

function commandLines(command: Command): string[] {
  const flags = Object.entries(command.flags);
  return [
    `### \`${command.name}\``,
    '',
    '```',
    command.usage,
    '```',
    '',
    command.summary,
    '',
    command.details,
    '',
    ...(flags.length > 0 ? ['Flags:', '', ...flags.map(([name, flag]) => flagLine(name, flag)), ''] : []),
    'JSON fields, besides `ok` and `command`:',
    '',
    ...Object.entries(command.output).map(([name, meaning]) => `- \`${name}\`: ${meaning}`),
    '',
    'Exit codes:',
    '',
    ...Object.entries(command.exits).map(([code, meaning]) => `- \`${code}\`: ${meaning}`),
    '',
  ];
}

export function cliDoc(commands: Command[]): string {
  const example = problemLine({
    severity: 'error',
    check: 'manifest',
    file: 'suite.yaml',
    line: 12,
    column: 3,
    message: 'Unknown key "nmae".',
    fix: 'Remove it, or fix its spelling: the keys are in "dashagent docs reference".',
  });
  const lines = [
    '<!-- Generated from packages/cli/src/commands by `pnpm --filter @dashagent/cli run docs`. Edit the command table, not this file. -->',
    '',
    `# The ${CLI_NAME} CLI`,
    '',
    `\`${CLI_NAME} <command> [arguments] [flags]\` builds AI Suites with your own coding agent. Every command is non-interactive: nothing ever waits for input.`,
    '',
    '## What every command shares',
    '',
    'Flags every command takes:',
    '',
    ...Object.entries(COMMON_FLAGS).map(([name, flag]) => flagLine(name, flag)),
    '',
    'How every command answers:',
    '',
    `- **JSON:** with \`--json\`, a command prints one JSON object on stdout and nothing else: \`{ "ok": true, "command": "<name>", … }\`, with the fields listed under each command. \`ok\` is true only when the exit code is 0. \`dev\` prints one line once it's ready, then keeps running.`,
    '- **Errors:** a failure that isn\'t a finding (wrong usage, a missing piece of the environment) prints `{ "ok": false, "command", "error": { "code", "message", "fix" } }` with `--json`, or the message and the fix on stderr.',
    `- **Help as data:** \`${CLI_NAME} --help --json\` lists the commands; \`${CLI_NAME} <command> --help --json\` gives one command's usage, flags, JSON fields and exit codes.`,
    '',
    'Exit codes, the same for every command (they never change):',
    '',
    ...Object.entries(EXIT).map(([name, code]) => `- \`${code}\` ${name}: ${EXIT_MEANINGS[name as keyof typeof EXIT]}`),
    '',
    '## Problems',
    '',
    '`validate` and `pack` report what they find as problems, each one written so an agent can act on it without guessing:',
    '',
    '- `severity`: `error` (the app refuses it) or `warning` (it works, but needs a look).',
    `- \`check\`: what found it: ${CHECKS.map((check) => `\`${check}\``).join(', ')}.`,
    '- `file`: relative to the suite folder, with forward slashes; `.` for the folder itself.',
    '- `line`, `column`: where in the file, or null.',
    "- `message`: what's wrong, in plain words.",
    '- `fix`: what to change, as a sentence.',
    '',
    'In text, one problem is one line:',
    '',
    '```',
    example,
    '```',
    '',
    '## Commands',
    '',
    commands.map((command) => `[\`${command.name}\`](#${command.name})`).join(' · '),
    '',
    ...commands.flatMap(commandLines),
  ];
  return `${lines.join('\n').trimEnd()}\n`;
}
