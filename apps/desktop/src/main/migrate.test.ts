import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MIGRATION_MARKER, migrateFromDashagent, migrationPlan, movedPath, type MigrationPlan } from './migrate';

let root: string;
let plan: MigrationPlan;

const write = (path: string, text: string) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};
const json = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as Record<string, any>;

/** A Dashagent-shaped data folder and suites folder: one suite with its context and checkpoints, a shortcut, caches. */
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'halfdesk-migrate-'));
  plan = {
    from: { data: join(root, 'AppData', 'Dashagent'), suites: join(root, 'home', 'Dashagent'), keychain: 'Dashagent' },
    to: { data: join(root, 'AppData', 'Halfdesk'), suites: join(root, 'home', 'Halfdesk'), keychain: 'Halfdesk' },
  };
  const blog = join(plan.from.suites, 'blog');
  write(join(blog, 'suite.yaml'), 'name: Blog\n');
  write(join(blog, '.dashagent', 'context', 'notes.md'), 'For founders.');
  write(join(plan.from.data, 'suites.json'), `${JSON.stringify({ version: 1, suites: [{ id: 'b1', folder: blog, source: { location: { path: 'D:\\work\\blog' } } }] }, null, 2)}\n`);
  write(join(plan.from.data, 'settings.json'), '{"keys":[{"name":"OPENAI_API_KEY"}]}');
  write(join(plan.from.data, 'shortcuts.json'), JSON.stringify({ b1: { name: 'Blog', icon: 'abc', files: [join(root, 'Desktop', 'Blog.lnk')] } }));
  write(join(plan.from.data, 'git', 'b1', 'HEAD'), 'ref: refs/heads/main\n');
  write(join(plan.from.data, 'Cache', 'data_0'), 'cache');
  write(join(plan.from.data, 'lockfile'), '');
  write(join(plan.from.data, 'Local Storage', 'leveldb', '000003.log'), 'halfdesk');
  // An agent's link to its latest log (a junction needs no rights on Windows).
  write(join(plan.from.data, 'antigravity', 'log', 'cli-1.log'), 'log');
  symlinkSync(join(plan.from.data, 'antigravity', 'log'), join(plan.from.data, 'antigravity', 'latest'), 'junction');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('the move from Dashagent', () => {
  it('copies both folders once, points stored paths at the new ones and keeps the old ones as a backup', () => {
    const record = migrateFromDashagent(plan, { now: new Date(Date.UTC(2026, 11, 2)) });
    expect(record).toMatchObject({ data: true, suites: { copied: ['blog'], kept: [] }, keychain: { from: 'Dashagent', done: false } });

    const suites = json(join(plan.to.data, 'suites.json'));
    expect(suites['suites'][0].folder).toBe(join(plan.to.suites, 'blog'));
    // A path outside the moved folders (the import's source) stays.
    expect(suites['suites'][0].source.location.path).toBe('D:\\work\\blog');
    expect(readFileSync(join(plan.to.suites, 'blog', '.halfdesk', 'context', 'notes.md'), 'utf8')).toBe('For founders.');
    expect(existsSync(join(plan.to.data, 'git', 'b1', 'HEAD'))).toBe(true);
    expect(existsSync(join(plan.to.data, 'Local Storage', 'leveldb', '000003.log'))).toBe(true);
    // Chromium's caches and locks stay behind, and so do links (they'd point back into the old folder).
    expect(existsSync(join(plan.to.data, 'Cache'))).toBe(false);
    expect(existsSync(join(plan.to.data, 'lockfile'))).toBe(false);
    expect(existsSync(join(plan.to.data, 'antigravity', 'log', 'cli-1.log'))).toBe(true);
    expect(existsSync(join(plan.to.data, 'antigravity', 'latest'))).toBe(false);
    // Every shortcut is rewritten at the first sync, with Halfdesk's executable.
    expect(json(join(plan.to.data, 'shortcuts.json'))['b1']).toMatchObject({ name: 'Blog', icon: '' });

    // The backup is untouched.
    expect(json(join(plan.from.data, 'suites.json'))['suites'][0].folder).toBe(join(plan.from.suites, 'blog'));
    expect(existsSync(join(plan.from.suites, 'blog', '.dashagent', 'context', 'notes.md'))).toBe(true);

    expect(json(join(plan.to.data, MIGRATION_MARKER))).toMatchObject({ at: '2026-12-02T00:00:00.000Z', keychain: { from: 'Dashagent', done: false } });
    expect(migrateFromDashagent(plan)).toBeNull();
  });

  it("never copies over Halfdesk's own data or a suite folder it already has", () => {
    write(join(plan.to.data, 'suites.json'), '{"version":1,"suites":[]}');
    write(join(plan.to.suites, 'blog', 'suite.yaml'), 'name: Mine\n');
    const record = migrateFromDashagent(plan);
    expect(record).toMatchObject({ data: false, suites: { copied: [], kept: ['blog'] } });
    expect(readFileSync(join(plan.to.data, 'suites.json'), 'utf8')).toBe('{"version":1,"suites":[]}');
    expect(readFileSync(join(plan.to.suites, 'blog', 'suite.yaml'), 'utf8')).toBe('name: Mine\n');
  });

  it('a copy that fails midway leaves no marker and no half suite, and the next start finishes it', () => {
    write(join(plan.from.suites, 'notes', 'suite.yaml'), 'name: Notes\n');
    let calls = 0;
    const failing: typeof cpSync = (source, destination, options) => {
      if (++calls === 3) throw new Error('EBUSY: resource busy or locked');
      cpSync(source, destination, options);
    };
    expect(() => migrateFromDashagent(plan, { copy: failing })).toThrow(/EBUSY/);
    expect(existsSync(join(plan.to.data, MIGRATION_MARKER))).toBe(false);
    // The data and the first suite were copied; the second suite never got its name.
    expect(existsSync(join(plan.to.data, 'suites.json'))).toBe(true);
    expect(existsSync(join(plan.to.suites, 'notes'))).toBe(false);

    const record = migrateFromDashagent(plan);
    expect(record).toMatchObject({ data: true, suites: { copied: ['notes'], kept: ['blog'] } });
    expect(json(join(plan.to.data, 'suites.json'))['suites'][0].folder).toBe(join(plan.to.suites, 'blog'));
    expect(readFileSync(join(plan.to.suites, 'notes', 'suite.yaml'), 'utf8')).toBe('name: Notes\n');
    expect(existsSync(join(plan.to.data, 'migrating-from-dashagent'))).toBe(false);
  });

  it('does nothing, and leaves no marker, when there was no Dashagent', () => {
    rmSync(join(root, 'AppData', 'Dashagent'), { recursive: true });
    rmSync(join(root, 'home', 'Dashagent'), { recursive: true });
    expect(migrateFromDashagent(plan)).toBeNull();
    expect(existsSync(join(plan.to.data, MIGRATION_MARKER))).toBe(false);
  });
});

describe('which runs move Dashagent', () => {
  const base = { packaged: true, test: false, updateTest: false, selfTest: false, home: 'H', appData: 'A', to: { data: 'D', suites: 'S', keychain: 'Halfdesk' } };
  const own = { HALFDESK_USER_DATA: 'D', HALFDESK_SUITES_DIR: 'S', HALFDESK_KEYCHAIN_SERVICE: 'K' };
  const from = { HALFDESK_MIGRATE_FROM: 'old', HALFDESK_MIGRATE_KEYCHAIN_FROM: 'Dashagent-x-test' };

  it("only an installed app on the user's own folders takes Dashagent's", () => {
    expect(migrationPlan({ ...base, env: {} })?.from).toEqual({ data: join('A', 'Dashagent'), suites: join('H', 'Dashagent'), keychain: 'Dashagent' });
    expect(migrationPlan({ ...base, env: { HALFDESK_USER_DATA: 'D' } })).toBeNull();
    expect(migrationPlan({ ...base, updateTest: true, env: {} })).toBeNull();
    expect(migrationPlan({ ...base, selfTest: true, env: {} })).toBeNull();
    // A release build ignores the test variables.
    expect(migrationPlan({ ...base, env: from })?.from.keychain).toBe('Dashagent');
  });

  it('a test instance or a development run moves only what it is pointed at, into folders of its own', () => {
    expect(migrationPlan({ ...base, test: true, env: {} })).toBeNull();
    expect(migrationPlan({ ...base, test: true, env: from })).toBeNull();
    expect(migrationPlan({ ...base, packaged: false, env: { ...own, ...from } })?.from).toEqual({ data: join('old', 'userdata'), suites: join('old', 'suites'), keychain: 'Dashagent-x-test' });
  });
});

describe('a moved path', () => {
  const moves = [{ from: 'C:\\Users\\ana\\Dashagent', to: 'C:\\Users\\ana\\Halfdesk' }];
  it('moves only under the whole folder, in any case or slash on Windows', () => {
    expect(movedPath('C:\\Users\\ana\\Dashagent\\blog', moves, true)).toBe('C:\\Users\\ana\\Halfdesk\\blog');
    expect(movedPath('c:/users/ana/dashagent/blog', moves, true)).toBe('C:\\Users\\ana\\Halfdesk/blog');
    expect(movedPath('C:\\Users\\ana\\Dashagent', moves, true)).toBe('C:\\Users\\ana\\Halfdesk');
    expect(movedPath('C:\\Users\\ana\\Dashagent2\\blog', moves, true)).toBe('C:\\Users\\ana\\Dashagent2\\blog');
    expect(movedPath('c:/users/ana/dashagent/blog', moves, false)).toBe('c:/users/ana/dashagent/blog');
  });
});
