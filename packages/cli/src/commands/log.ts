import { existsSync, readFileSync } from 'node:fs';
import { DEV_LOG_TYPES, DevLogEntry, type DevLogType } from '@dashagent/types';
import type { Command } from '../command';
import { CLI_NAME } from '../names';
import { CliError, EXIT } from '../output';
import { devPaths, findProject } from '../project';

export const logCommand: Command = {
  name: 'log',
  summary: "Read the dev log (dashagent dev's, or the app's developer mode's), filtered.",
  usage: 'dashagent log [folder] [--app] [--type <type>]... [--since <time>] [--tail <n>] [--errors]',
  details: 'Each entry is one JSON object (dashagent docs dev-log). Prints the newest last.',
  flags: {
    app: { type: 'boolean', description: "Read the app's developer-mode log (app-log.jsonl) instead of dev's." },
    type: { type: 'string', multiple: true, value: '<type>', description: 'Only this type: build, reload, call, net, gate, action, run, error, console or pull. Repeat for more.' },
    since: { type: 'string', value: '<time>', description: 'Only entries after this ISO time, or this long ago (30s, 5m).' },
    tail: { type: 'string', value: '<n>', description: 'Only the last n entries. Default 50.' },
    errors: { type: 'boolean', description: 'Only what went wrong: errors, failed calls and actions, failed builds and refused requests.' },
  },
  output: { file: 'The log read, absolute.', entries: 'The entries, oldest first.' },
  exits: { [EXIT.ok]: 'Read (maybe nothing).', [EXIT.environment]: 'No log yet: run dashagent dev, or turn on developer mode in the app.' },
  async run({ positionals, flags, cwd }) {
    const filter = logFilter(flags, Date.now());
    const paths = devPaths(findProject(cwd, positionals[0]));
    const file = flags['app'] ? paths.appLog : paths.devLog;
    if (!existsSync(file)) {
      throw new CliError(
        EXIT.environment,
        `There's no log yet: ${file} doesn't exist.`,
        flags['app'] ? `Run "${CLI_NAME} open" and turn on developer mode in the app, then read it again.` : `Run "${CLI_NAME} dev", use the page, then read it again.`,
      );
    }
    const entries = filterLog(parseLog(readFileSync(file, 'utf8')), filter);
    return { code: EXIT.ok, data: { file, entries }, text: entries.length > 0 ? entries.map(entryLine).join('\n') : `Nothing in ${file} matches.` };
  },
};

export interface LogFilter {
  types: DevLogType[] | null;
  /** Entries at or after this time, in ms. */
  since: number | null;
  errors: boolean;
  tail: number;
}

/** The flags as a filter; a bad value is wrong usage. */
export function logFilter(flags: Record<string, unknown>, now: number): LogFilter {
  const usage = (message: string, fix: string) => new CliError(EXIT.usage, message, fix);
  const types = Array.isArray(flags['type']) ? (flags['type'] as string[]) : typeof flags['type'] === 'string' ? [flags['type']] : null;
  for (const type of types ?? []) {
    if (!DEV_LOG_TYPES.includes(type as DevLogType)) throw usage(`There's no entry type "${type}".`, `Use one of: ${DEV_LOG_TYPES.join(', ')}.`);
  }
  let since: number | null = null;
  if (typeof flags['since'] === 'string') {
    const ago = /^(\d+)(s|m|h|d)$/.exec(flags['since']);
    since = ago ? now - Number(ago[1]) * { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 }[ago[2] as 's' | 'm' | 'h' | 'd'] : Date.parse(flags['since']);
    if (Number.isNaN(since)) throw usage(`"${flags['since']}" isn't a time.`, 'Give an ISO time (2026-12-01T09:30:00Z) or a duration (30s, 5m, 2h, 1d).');
  }
  let tail = 50;
  if (typeof flags['tail'] === 'string') {
    tail = Number(flags['tail']);
    if (!Number.isInteger(tail) || tail < 1) throw usage(`"${flags['tail']}" isn't a number of entries.`, 'Give a whole number of 1 or more, such as --tail 20.');
  }
  return { types: types as DevLogType[] | null, since, errors: Boolean(flags['errors']), tail };
}

/** Every line that is a log entry; anything else (a line cut by a crash, an older format) is left out. */
export function parseLog(text: string): DevLogEntry[] {
  const entries: DevLogEntry[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const parsed = DevLogEntry.safeParse(JSON.parse(line));
      if (parsed.success) entries.push(parsed.data);
    } catch {
      // Not JSON.
    }
  }
  return entries;
}

/** Whether an entry is something that went wrong. */
export function failed(entry: DevLogEntry): boolean {
  switch (entry.type) {
    case 'error':
      return true;
    case 'call':
    case 'action':
    case 'build':
      return !entry.ok;
    case 'net':
      return entry.refused !== null;
    case 'gate':
      return entry.state === 'rejected';
    case 'pull':
      return entry.error !== null;
    default:
      return false;
  }
}

export function filterLog(entries: DevLogEntry[], filter: LogFilter): DevLogEntry[] {
  const kept = entries.filter(
    (entry) =>
      (!filter.types || filter.types.includes(entry.type)) &&
      (filter.since === null || Date.parse(entry.t) >= filter.since) &&
      (!filter.errors || failed(entry)),
  );
  return kept.slice(Math.max(0, kept.length - filter.tail));
}

/** One line of text per entry: the time, the type and what happened. */
function entryLine(entry: DevLogEntry): string {
  const what = (() => {
    switch (entry.type) {
      case 'build':
        return `${entry.ok ? 'built' : 'failed'} in ${entry.ms} ms${entry.problems.length ? `: ${entry.problems.map((p) => `${p.file}${p.line ? `:${p.line}` : ''} ${p.message}`).join('; ')}` : ''}`;
      case 'reload':
        return `${entry.reason}${entry.files.length ? ` (${entry.files.join(', ')})` : ''}`;
      case 'call':
        return `${entry.method}(${entry.params}) ${entry.ok ? `→ ${entry.result ?? 'ok'}` : `failed: ${entry.error}`} ${entry.ms} ms`;
      case 'net':
        return `${entry.method} ${entry.url} ${entry.status ?? '–'}${entry.refused ? ` refused: ${entry.refused}` : ''}`;
      case 'gate':
        return `${entry.target} ${entry.kind} ${entry.state}${entry.label ? `: ${entry.label}` : ''}`;
      case 'action':
        return `${entry.name} ${entry.ok ? 'ok' : `failed (exit ${entry.exitCode ?? '–'})`}${entry.summary ? `: ${entry.summary}` : ''}${!entry.ok && entry.stderr ? ` ${entry.stderr}` : ''}`;
      case 'run':
        return `${entry.runId} ${entry.kind}${entry.workflow ? ` ${entry.workflow}` : ''} ${entry.status}${entry.simulated ? ' (simulated)' : ''}`;
      case 'error':
        return `${entry.where}: ${entry.message}${entry.file ? ` at ${entry.file}${entry.line ? `:${entry.line}` : ''}` : ''}`;
      case 'console':
        return `${entry.level}: ${entry.message}`;
      case 'pull':
        return entry.error ? `failed: ${entry.error}` : entry.applied ? `applied ${entry.files.join(', ')}` : `waiting: ${entry.waiting ?? ''}`;
    }
  })();
  return `${entry.t}  ${entry.type.padEnd(7)}  ${what}`;
}
