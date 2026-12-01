import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { DEV_LOG_SUMMARY, DEV_LOG_VERSION, DevLogEntry, type DashboardSdk, type DevLogInput, type DevLogSource, type Params } from '@dashagent/types';
import { scrub, type Secrets } from './scrub';

/**
 * M8b: the developer log's writer, shared by `dashagent dev` and the app's developer mode. One JSON object per line;
 * every key value is replaced by its label before a line is written, and the file keeps its last `maxLines` lines.
 * Writing never throws: a log must not break what it watches.
 */

export const DEV_LOG_MAX_LINES = 5000;

export interface DevLog {
  readonly path: string;
  write(entry: DevLogInput): void;
}

export interface DevLogOptions {
  source: DevLogSource;
  /** The key values to take out, read at each write (keys can change while the log is open). */
  secrets?: () => Secrets;
  maxLines?: number;
  now?: () => Date;
}

/** A value as a short string for the log: JSON, cut to the summary length with a trailing "…". */
export function summarize(value: unknown, max = DEV_LOG_SUMMARY): string {
  let text: string;
  try {
    text = typeof value === 'string' ? value : (JSON.stringify(value) ?? String(value));
  } catch {
    text = String(value);
  }
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

type FetchParams = Params<DashboardSdk, 'net.fetch'>;

/**
 * The `net` entry for one `net.fetch`, from its params and how it ended: a status, or the error that refused or failed
 * it (`checkCall`'s refusal, `netFetch`'s throw). Callers time and log around the call, so `net.ts` stays as it is.
 */
export function netEntry(params: FetchParams, outcome: { status: number } | { error: string }, ms: number): DevLogInput {
  return {
    type: 'net',
    method: params.method ?? 'GET',
    url: params.url,
    status: 'status' in outcome ? outcome.status : null,
    ms,
    keyHeaders: (params.keyHeaders ?? []).map((header) => header.key),
    refused: 'error' in outcome ? outcome.error : null,
  };
}

/** Keeps the file's last `max` lines. */
function trim(path: string, max: number): void {
  if (!existsSync(path)) return;
  const lines = readFileSync(path, 'utf8').split('\n').filter(Boolean);
  if (lines.length > max) writeFileSync(path, `${lines.slice(-max).join('\n')}\n`);
}

export function createDevLog(path: string, options: DevLogOptions): DevLog {
  const max = options.maxLines ?? DEV_LOG_MAX_LINES;
  const now = options.now ?? (() => new Date());
  let written = 0;
  try {
    mkdirSync(dirname(path), { recursive: true });
    trim(path, max);
  } catch {
    // An unwritable folder: every write below fails quietly too.
  }

  const line = (input: DevLogInput): string => {
    const entry = scrub({ v: DEV_LOG_VERSION, t: now().toISOString(), source: options.source, ...input }, options.secrets?.() ?? []);
    const checked = DevLogEntry.safeParse(entry);
    if (checked.success) return JSON.stringify(checked.data);
    // A writer's own bug: say so in the log instead of writing a line readers can't parse.
    const where = checked.error.issues.map((issue) => `${issue.path.join('.') || 'entry'}: ${issue.message}`).join('; ');
    return JSON.stringify({ v: DEV_LOG_VERSION, t: now().toISOString(), source: options.source, type: 'error', where: 'host', message: `A log entry of type "${input.type}" didn't match the format (${where}).`, stack: null, file: null, line: null });
  };

  return {
    path,
    write(input) {
      try {
        appendFileSync(path, `${line(input)}\n`);
        if (++written % max === 0) trim(path, max);
      } catch {
        // Never break the dev server or the app over a log line.
      }
    },
  };
}
