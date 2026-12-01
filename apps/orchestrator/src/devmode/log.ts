import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { createDevLog, NO_SECRETS, scrub, type DevLog, type Secrets } from '@dashagent/host';
import { DEV_LOG_VERSION, DevLogEntry, type DevLogInput, type DevLogType } from '@dashagent/types';
import type { ServiceContext } from '../context';
import { createSecrets } from '../dashboards/secrets';
import { isInside } from '../env/source-values';

/**
 * M8b: the app's developer log, one per suite in developer mode, written into the developer's project
 * (`<project>/.dashagent-dev/app-log.jsonl`) so the coding agent there reads what the app saw. Every entry has the
 * stored key values taken out before it's written or sent to the app (`dev.entry`); a summary is cut only after that,
 * so a cut can't leave part of a key behind.
 */

const DEV_DIR = '.dashagent-dev';
const LOG_FILE = 'app-log.jsonl';
/** The entries kept in memory per suite, for `dev.log` and the Developer panel. */
const KEPT = 1000;

/**
 * The developer's project for a source folder, as `dashagent` finds it: the parent of a folder named `suite` that sits
 * in a project (`package.json`, `CLAUDE.md` or `.dashagent-dev/` beside it), else the folder itself.
 */
export function projectOf(sourceDir: string): string {
  const parent = dirname(sourceDir);
  const twoLevels = basename(sourceDir) === 'suite' && ['package.json', DEV_DIR, 'CLAUDE.md'].some((name) => existsSync(join(parent, name)));
  return twoLevels ? parent : sourceDir;
}

/** Where the app's log goes; null when that would be inside the suites folder, which checkpoints sweep. */
export function appLogPath(sourceDir: string, suitesDir: string): string | null {
  const path = join(projectOf(sourceDir), DEV_DIR, LOG_FILE);
  return isInside(path, suitesDir) ? null : path;
}

/** Takes the key values out of a value, so a summary can be cut from it safely. */
export type Clean = <T>(value: T) => T;

/** What the dashboards and runs hooks write through: nothing at all while a suite's developer mode is off. */
export interface DevHooks {
  active(suiteId: string): boolean;
  write(suiteId: string, input: DevLogInput | ((clean: Clean) => DevLogInput)): void;
}

export interface DevLogs extends DevHooks {
  open(suiteId: string, path: string | null): void;
  close(suiteId: string): void;
  /** The last `tail` entries, oldest first, of the given types. */
  read(suiteId: string, path: string | null, types?: readonly DevLogType[], tail?: number): DevLogEntry[];
}

interface Open {
  log: DevLog | null;
  entries: DevLogEntry[];
  /** The time and key values of the entry being written, read by the file writer. */
  at: Date;
  secrets: Secrets;
  /** Writes go one after another, in the order they were asked for. */
  chain: Promise<void>;
}

/** The file's entries that still parse, oldest first. */
function fileEntries(path: string | null, max: number): DevLogEntry[] {
  if (!path || !existsSync(path)) return [];
  try {
    const lines = readFileSync(path, 'utf8').split('\n').filter(Boolean).slice(-max);
    return lines.flatMap((line) => {
      try {
        const parsed = DevLogEntry.safeParse(JSON.parse(line));
        return parsed.success ? [parsed.data] : [];
      } catch {
        return [];
      }
    });
  } catch {
    return [];
  }
}

export function createDevLogs(context: ServiceContext): DevLogs {
  const secrets = createSecrets(context);
  const open = new Map<string, Open>();

  return {
    active: (suiteId) => open.has(suiteId),
    open(suiteId, path) {
      if (open.has(suiteId)) return;
      const state: Open = { log: null, entries: fileEntries(path, KEPT), at: new Date(), secrets: NO_SECRETS, chain: Promise.resolve() };
      state.log = path ? createDevLog(path, { source: 'app', secrets: () => state.secrets, now: () => state.at }) : null;
      open.set(suiteId, state);
    },
    close(suiteId) {
      open.delete(suiteId);
    },
    write(suiteId, input) {
      const state = open.get(suiteId);
      if (!state) return;
      state.chain = state.chain
        .then(async () => {
          state.secrets = await secrets.forSuite(suiteId).catch(() => NO_SECRETS);
          state.at = new Date();
          const clean: Clean = (value) => scrub(value, state.secrets);
          const given = typeof input === 'function' ? input(clean) : input;
          state.log?.write(given);
          const entry = DevLogEntry.safeParse(clean({ v: DEV_LOG_VERSION, t: state.at.toISOString(), source: 'app', ...given }));
          if (!entry.success) return;
          state.entries.push(entry.data);
          if (state.entries.length > KEPT) state.entries.splice(0, state.entries.length - KEPT);
          context.emit({ name: 'dev.entry', payload: { suiteId, entry: entry.data } });
        })
        .catch(() => {
          // A log line must never break what it watches.
        });
    },
    read(suiteId, path, types, tail = 200) {
      const entries = open.get(suiteId)?.entries ?? fileEntries(path, KEPT);
      const wanted = types && types.length > 0 ? entries.filter((entry) => types.includes(entry.type)) : entries;
      return wanted.slice(-tail);
    },
  };
}
