import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanupLegacy, legacyNotice } from './legacy';

/**
 * The old suites' cleanup, on a copy of the user's backup app data when this computer has it (never on the real app
 * data, and the backup is only read), else on the same shape made here. The copy is arranged into the live layout
 * first: `git/<id>/`, a run and a schedule, which the backup itself doesn't hold.
 */

const BACKUP = 'C:\\Users\\Yossuf\\dashagent-import-test\\blog-backup\\appdata';
const BLOG = 'ispkj7tx';
const SALES = 'qzkxu2p9';

let base: string;
afterEach(() => rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

function appData(): { data: string; folder: string } {
  base = mkdtempSync(join(tmpdir(), 'dash-legacy-'));
  const data = join(base, 'appdata');
  // The entries' suite folders, pointed at a folder here: the cleanup must leave them on disk.
  const folder = join(base, 'Dashagent', 'blog');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'pipeline.yaml'), 'name: blog\n');
  if (existsSync(BACKUP)) {
    cpSync(BACKUP, data, { recursive: true });
    // The backup keeps the history flat (`git-<id>`); the app keeps it in `git/<id>`.
    mkdirSync(join(data, 'git'), { recursive: true });
    renameSync(join(data, `git-${BLOG}`), join(data, 'git', BLOG));
  } else {
    for (const file of ['changes.json', 'safety.json', 'setup.json']) write(join(data, 'pipelines', BLOG, file), '{}');
    write(join(data, 'git', BLOG, 'HEAD'), 'ref: refs/heads/main\n');
    write(join(data, 'settings.json'), '{"version":1}');
  }
  const list = JSON.parse(existsSync(join(data, 'pipelines.json')) ? readFileSync(join(data, 'pipelines.json'), 'utf8') : '{"version":1,"pipelines":[]}') as {
    pipelines: Array<{ id: string; folder: string }>;
  };
  list.pipelines = [
    { id: BLOG, folder },
    { id: SALES, folder: join(base, 'Dashagent', 'sales') },
    { id: '../../escape', folder },
  ];
  write(join(data, 'pipelines.json'), JSON.stringify(list));
  write(join(data, 'pipelines', BLOG, 'schedules.json'), '{"version":1,"schedules":[{"id":"s1"}]}');
  write(join(data, 'runs', BLOG, 'r1', 'run.json'), '{}');
  write(join(data, 'dashboards', BLOG, 'abc', 'index.js'), '');
  // A suite of the new app keeps everything.
  write(join(data, 'suites.json'), JSON.stringify({ version: 1, suites: [{ id: 'newsuite' }] }));
  write(join(data, 'runs', 'newsuite', 'r1', 'run.json'), '{}');
  return { data, folder };
}

function write(path: string, text: string): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
}

describe('cleanupLegacy', () => {
  it("removes each old entry's app data with its schedules, once, and leaves the folders and new suites alone", () => {
    const { data, folder } = appData();
    const settings = readFileSync(join(data, 'settings.json'), 'utf8');

    const result = cleanupLegacy(data);
    expect(result).toEqual({ removed: ['blog', 'sales'], notice: 'Removed 2 old pipelines made for an earlier Dashagent.' });
    for (const path of [join('pipelines', BLOG), join('runs', BLOG), join('git', BLOG), join('dashboards', BLOG), 'pipelines', 'pipelines.json']) {
      expect(existsSync(join(data, path)), path).toBe(false);
    }
    expect(existsSync(join(data, 'pipelines.json.removed'))).toBe(true);
    expect(existsSync(join(folder, 'pipeline.yaml'))).toBe(true);
    expect(existsSync(join(data, 'runs', 'newsuite', 'r1', 'run.json'))).toBe(true);
    expect(readFileSync(join(data, 'settings.json'), 'utf8')).toBe(settings);

    expect(cleanupLegacy(data)).toEqual({ removed: [], notice: null });
    // A later start still finds the notice, for an app that wasn't listening the first time.
    expect(legacyNotice(data)).toBe('Removed 2 old pipelines made for an earlier Dashagent.');
  });
});
