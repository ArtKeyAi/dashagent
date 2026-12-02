import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

/**
 * The one-time move from Dashagent, Halfdesk's name until December 2026. On the first start of an installed Halfdesk
 * it copies Dashagent's data folder and suites folder over, points the paths stored in the copies at the new folders,
 * and leaves the old folders as they were, as a backup. The marker file, written last, makes it happen once; the
 * orchestrator then copies the keychain entries it names. Plain functions over the file system, so it can be tested.
 */

/** In the new data folder. Written last: until it exists, the next start tries again. */
export const MIGRATION_MARKER = 'migrated-from-dashagent.json';
/** In the new data folder while a copy runs: a start that finds it copies the data again, over the half-done copy. */
const IN_PROGRESS = 'migrating-from-dashagent';
/** Dashagent's name for its folders (the data folder in the OS's app-data place, the suites folder in home). */
export const LEGACY_NAME = 'Dashagent';

export interface Places {
  data: string;
  suites: string;
  /** The keychain service the app's keys are stored under. */
  keychain: string;
}

export interface MigrationPlan {
  from: Places;
  to: Places;
}

/** The marker's content: what was copied. The orchestrator sets `keychain.done` once it has copied the keys. */
export interface MigrationRecord {
  version: 1;
  at: string;
  from: Places;
  to: Places;
  /** The data folder was copied (false when the new one already held Halfdesk's own data). */
  data: boolean;
  /** Entries of the suites folder copied over, and those left alone because the new folder had one of that name. */
  suites: { copied: string[]; kept: string[] };
  keychain: { from: string; done: boolean; copied?: number };
}

/**
 * Chromium's caches and locks: rebuilt on their own, and a lock copied over could make the new app think it's running.
 * The marker is never copied either.
 */
const NOT_COPIED = new Set([
  'cache',
  'code cache',
  'gpucache',
  'gpupersistentcache',
  'grshadercache',
  'shadercache',
  'dawngraphitecache',
  'dawnwebgpucache',
  'shared dictionary',
  'blob_storage',
  'crashpad',
  'devtoolsactiveport',
  'lockfile',
  'singletonlock',
  'singletoncookie',
  'singletonsocket',
  MIGRATION_MARKER,
]);

/** Files of the app's own that mean the new data folder is already Halfdesk's, so nothing is copied over it. */
const OWN_DATA = ['suites.json', 'settings.json'];

/**
 * Which migration this run does, or null for none. Only an installed app on the user's own data moves Dashagent's
 * folders: never a development run, a test instance, the update-test build, the update self-test or a run pointed at
 * other folders. A test instance or a development run migrates only when told where from, with `HALFDESK_MIGRATE_FROM`
 * (a folder holding `userdata` and `suites`, the shape of a Dashagent test instance's folder) and
 * `HALFDESK_MIGRATE_KEYCHAIN_FROM`, and only into folders and a keychain service of its own.
 */
export function migrationPlan(options: {
  packaged: boolean;
  test: boolean;
  updateTest: boolean;
  selfTest: boolean;
  env: NodeJS.ProcessEnv;
  home: string;
  appData: string;
  to: Places;
}): MigrationPlan | null {
  const { env, to } = options;
  const own = Boolean(env['HALFDESK_USER_DATA'] && env['HALFDESK_SUITES_DIR'] && env['HALFDESK_KEYCHAIN_SERVICE']);
  if (options.test || !options.packaged) {
    const from = env['HALFDESK_MIGRATE_FROM'];
    const keychain = env['HALFDESK_MIGRATE_KEYCHAIN_FROM'];
    if (!from || !keychain || !own) return null;
    return { from: { data: join(from, 'userdata'), suites: join(from, 'suites'), keychain }, to };
  }
  if (options.updateTest || options.selfTest || env['HALFDESK_USER_DATA'] || env['HALFDESK_SUITES_DIR'] || env['HALFDESK_KEYCHAIN_SERVICE']) return null;
  return { from: { data: join(options.appData, LEGACY_NAME), suites: join(options.home, LEGACY_NAME), keychain: LEGACY_NAME }, to };
}

/**
 * Moves Dashagent's folders over once. Returns what it did, or null when it did nothing (done before, or nothing to
 * move). Throws if a copy fails: the marker isn't written, so the next start does it again, over what this one left.
 * Each suite folder lands under a temporary name first, so a suite folder in the new place is always whole.
 */
export function migrateFromDashagent(plan: MigrationPlan, options: { now?: Date; copy?: typeof cpSync } = {}): MigrationRecord | null {
  const { from, to } = plan;
  const copy = options.copy ?? cpSync;
  const now = options.now ?? new Date();
  if (existsSync(join(to.data, MIGRATION_MARKER))) return null;
  const hasData = isDir(from.data);
  const hasSuites = isDir(from.suites);
  if (!hasData && !hasSuites) return null;

  const inProgress = join(to.data, IN_PROGRESS);
  const again = existsSync(inProgress);
  const data = hasData && (again || !OWN_DATA.some((file) => existsSync(join(to.data, file))));
  mkdirSync(to.data, { recursive: true });
  writeFileSync(inProgress, now.toISOString());
  if (data) {
    copy(from.data, to.data, {
      recursive: true,
      force: true,
      preserveTimestamps: true,
      // Links stay behind too (an agent's log link, a junction): a copy would point back into the old folder, and a
      // second copy over one fails, which would stop a half-done copy from being redone.
      filter: (source) => source === from.data || (!NOT_COPIED.has(basename(source).toLowerCase()) && !lstatSync(source).isSymbolicLink()),
    });
  }

  const suites: MigrationRecord['suites'] = { copied: [], kept: [] };
  if (hasSuites) {
    for (const name of readdirSync(from.suites)) {
      const target = join(to.suites, name);
      if (existsSync(target)) {
        suites.kept.push(name);
        continue;
      }
      const copying = join(to.suites, `.${name}.copying`);
      rmSync(copying, { recursive: true, force: true });
      copy(join(from.suites, name), copying, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true });
      renameAppFolder(copying);
      renameSync(copying, target);
      suites.copied.push(name);
    }
  }

  if (data) {
    const moves = [
      { from: from.suites, to: to.suites },
      { from: from.data, to: to.data },
    ];
    for (const file of jsonFiles(to.data)) repointFile(file, (value) => movedPath(value, moves));
    retargetShortcuts(to.data);
  }

  const record: MigrationRecord = {
    version: 1,
    at: now.toISOString(),
    from,
    to,
    data,
    suites,
    keychain: { from: from.keychain, done: false },
  };
  writeFileSync(join(to.data, MIGRATION_MARKER), `${JSON.stringify(record, null, 2)}\n`);
  rmSync(inProgress, { force: true });
  return record;
}

const isDir = (path: string) => existsSync(path) && statSync(path).isDirectory();

/** A suite folder's own `.dashagent` (its context) becomes `.halfdesk`, the name the app reads now. */
function renameAppFolder(folder: string): void {
  const old = join(folder, '.dashagent');
  const next = join(folder, '.halfdesk');
  if (isDir(old) && !existsSync(next)) renameSync(old, next);
}

/**
 * A stored path moved with its folder: `C:\Users\me\Dashagent\blog` becomes `C:\Users\me\Halfdesk\blog`. Only a whole
 * leading folder counts (`…\Dashagent2` stays). Windows compares paths in any case and with either slash.
 */
export function movedPath(value: string, moves: ReadonlyArray<{ from: string; to: string }>, caseless = process.platform === 'win32'): string {
  const key = (text: string) => (caseless ? text.replaceAll('\\', '/').toLowerCase() : text);
  for (const move of moves) {
    if (value.length < move.from.length || key(value.slice(0, move.from.length)) !== key(move.from)) continue;
    const rest = value.slice(move.from.length);
    if (rest === '' || rest.startsWith('/') || rest.startsWith('\\')) return move.to + rest;
  }
  return value;
}

/** Every `.json` file in the data folder, outside Chromium's own folders and the checkpoint repositories. */
function jsonFiles(dir: string): string[] {
  const files: string[] = [];
  const walk = (folder: string, depth: number) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) {
        if (depth === 0 && (entry.name === 'git' || entry.name === 'Local Storage' || entry.name === 'Network')) continue;
        walk(path, depth + 1);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.json')) {
        files.push(path);
      }
    }
  };
  walk(dir, 0);
  return files;
}

/** Rewrites a JSON file's string values through `map`, only when one changed. A file that isn't JSON is left alone. */
function repointFile(file: string, map: (value: string) => string): void {
  let text: string;
  let parsed: unknown;
  try {
    text = readFileSync(file, 'utf8');
    parsed = JSON.parse(text);
  } catch {
    return;
  }
  let changed = false;
  const visit = (value: unknown): unknown => {
    if (typeof value === 'string') {
      const next = map(value);
      if (next !== value) changed = true;
      return next;
    }
    if (Array.isArray(value)) return value.map(visit);
    if (typeof value === 'object' && value !== null) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, visit(item)]));
    return value;
  };
  const next = visit(parsed);
  if (!changed) return;
  const indent = /^[[{]\r?\n( +)/.exec(text)?.[1]?.length ?? 0;
  writeFileSync(file, `${JSON.stringify(next, null, indent)}${text.endsWith('\n') ? '\n' : ''}`);
}

/**
 * M6e's suite shortcuts start Dashagent's executable, which the old app's uninstall removes. Forgetting each one's icon
 * makes the first sync rewrite every shortcut that still exists, with Halfdesk's executable and ids.
 */
function retargetShortcuts(dataDir: string): void {
  const file = join(dataDir, 'shortcuts.json');
  let registry: unknown;
  try {
    registry = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return;
  }
  if (typeof registry !== 'object' || registry === null) return;
  for (const entry of Object.values(registry as Record<string, unknown>)) {
    if (typeof entry === 'object' && entry !== null && 'icon' in entry) (entry as { icon: unknown }).icon = '';
  }
  writeFileSync(file, `${JSON.stringify(registry, null, 2)}\n`);
}
