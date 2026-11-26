import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import type { EventOf, OrchestratorEvents } from '@dashagent/types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openCheckpoints, UndoConflictError, type Checkpoints } from '../pipelines/checkpoints';
import { writeJsonAtomic } from '../runs/files';
import { changeDiff, changesFile, DIFF_CAP_BYTES, listChanges, recordChange, undoChange, type ChangeDeps, type NewChange } from './index';

const PIPELINE = 'abcd1234';
let base: string;
let folder: string;
let deps: ChangeDeps;
let events: EventOf<OrchestratorEvents>[];
let checkpoints: Checkpoints;

beforeEach(async () => {
  base = mkdtempSync(join(tmpdir(), 'dash-changes-'));
  folder = join(base, 'folder');
  mkdirSync(folder);
  events = [];
  deps = { dataDir: join(base, 'data'), emit: (event) => events.push(event) };
  write('AGENTS.md', '# Notes\n\nWrite short notes.\n');
  write('notes/old.md', 'old\n');
  checkpoints = openCheckpoints({ dataDir: deps.dataDir, pipelineId: PIPELINE, folder });
  await checkpoints.ensureRepo();
});

afterEach(() => {
  rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function write(path: string, content: string | Buffer): void {
  mkdirSync(dirname(join(folder, path)), { recursive: true });
  writeFileSync(join(folder, path), content);
}

function hashes(dir = folder, into: Record<string, string> = {}): Record<string, string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) hashes(path, into);
    else into[relative(folder, path).replaceAll('\\', '/')] = createHash('sha256').update(readFileSync(path)).digest('hex');
  }
  return into;
}

/** What a service does: write, commit just those paths, record the change. */
async function change(files: Record<string, string | Buffer | null>, summary: string, extra: Partial<NewChange> = {}) {
  for (const [path, content] of Object.entries(files)) {
    if (content === null) rmSync(join(folder, path));
    else write(path, content);
  }
  const commit = await checkpoints.commitPaths(Object.keys(files), summary);
  if (!commit) throw new Error('nothing to commit');
  return recordChange(deps, PIPELINE, { kind: 'edit', by: 'you', summary, request: null, commit, ...extra }, checkpoints);
}

describe('the change history (M6)', () => {
  it('undoes an older learned rule by taking just that rule out, though later rules rewrote rules.md', async () => {
    const intro = '# Rules\n\nRules learned from your feedback land here, one per line. Every step follows them.\n\n';
    const rules = (...lines: string[]) => `${intro}${lines.map((line) => `- ${line}`).join('\n')}\n`;
    const learned = { kind: 'rule' as const, by: 'learned' as const };
    await change({ 'rules.md': rules('Keep posts under 800 words.') }, 'New rule: short posts', learned);
    const dates = await change({ 'rules.md': rules('Keep posts under 800 words.', 'Write dates as YYYY-MM-DD.') }, 'New rule: dates', learned);
    await change({ 'rules.md': rules('Keep posts under 700 words.', 'Write dates as YYYY-MM-DD.', 'End with a one-line summary.') }, 'Merged: shorter posts', learned);

    const undone = await undoChange(deps, PIPELINE, checkpoints, dates.id, folder);
    expect(undone.undone).toBe(true);
    const text = readFileSync(join(folder, 'rules.md'), 'utf8');
    expect(text).not.toContain('YYYY-MM-DD');
    expect(text).toContain('- Keep posts under 700 words.');
    expect(text).toContain('- End with a one-line summary.');
    expect(await checkpoints.pendingChanges((await checkpoints.head())!)).toEqual([]);
  }, 60_000);

  it('undoes an older change by id while a later one stays, once, and tells the app', async () => {
    const first = await change({ 'rules.md': '- Be brief.\n' }, 'Added a rule', { kind: 'rule', by: 'learned' });
    const second = await change({ 'AGENTS.md': '# Notes\n\nWrite long notes.\n' }, 'Asked for long notes');
    expect(listChanges(deps.dataDir, PIPELINE)).toMatchObject([
      { id: second.id, kind: 'edit', by: 'you', canUndo: true },
      { id: first.id, kind: 'rule', by: 'learned', canUndo: true, files: [{ path: 'rules.md', change: 'added' }] },
    ]);

    events.length = 0;
    expect(await undoChange(deps, PIPELINE, checkpoints, first.id)).toMatchObject({ id: first.id, undone: true, canUndo: false });
    expect(existsSync(join(folder, 'rules.md'))).toBe(false);
    expect(readFileSync(join(folder, 'AGENTS.md'), 'utf8')).toContain('Write long notes.');
    expect(listChanges(deps.dataDir, PIPELINE).map((item) => [item.id, item.canUndo])).toEqual([
      [second.id, true],
      [first.id, false],
    ]);
    expect(events).toEqual([{ name: 'history.changed', payload: { pipelineId: PIPELINE } }]);
    await expect(undoChange(deps, PIPELINE, checkpoints, first.id)).rejects.toThrow('"Added a rule" is undone already.');
    await expect(undoChange(deps, PIPELINE, checkpoints, 'zzzz9999')).rejects.toThrow('There is no change zzzz9999');
  }, 60_000);

  it('refuses an undo that clashes with a later change, with the folder and the history unchanged', async () => {
    const first = await change({ 'AGENTS.md': '# Notes\n\nWrite long notes.\n' }, 'Asked for long notes');
    await change({ 'AGENTS.md': '# Notes\n\nWrite long notes, with sources.\n' }, 'Asked for sources');
    const before = hashes();
    const error = await undoChange(deps, PIPELINE, checkpoints, first.id).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(UndoConflictError);
    expect((error as Error).message).toBe(`Can't undo "Asked for long notes": AGENTS.md changed since, in ways that clash with it. Nothing was changed.`);
    expect(hashes()).toEqual(before);
    expect(listChanges(deps.dataDir, PIPELINE).every((item) => !item.undone)).toBe(true);
  }, 60_000);

  it('gives each file before and after: added, modified, deleted, binary and cut long', async () => {
    const long = 'x'.repeat(DIFF_CAP_BYTES + 10);
    const made = await change(
      {
        'AGENTS.md': '# Notes\n\nWrite long notes.\n',
        'notes/old.md': null,
        'notes/new.md': 'new\n',
        'dashboard/logo.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]),
        'data/long.txt': long,
      },
      'Rewrote the notes',
    );
    const diff = await changeDiff(deps.dataDir, PIPELINE, made.id, checkpoints);
    expect(diff).toEqual([
      { path: 'AGENTS.md', change: 'modified', before: '# Notes\n\nWrite short notes.\n', after: '# Notes\n\nWrite long notes.\n', binary: false, truncated: false },
      { path: 'dashboard/logo.png', change: 'added', before: null, after: null, binary: true, truncated: false },
      { path: 'data/long.txt', change: 'added', before: null, after: long.slice(0, DIFF_CAP_BYTES), binary: false, truncated: true },
      { path: 'notes/new.md', change: 'added', before: null, after: 'new\n', binary: false, truncated: false },
      { path: 'notes/old.md', change: 'deleted', before: 'old\n', after: null, binary: false, truncated: false },
    ]);
  }, 60_000);

  it('reads a changes.json written before M6, whose records have no author', () => {
    writeJsonAtomic(changesFile(deps.dataDir, PIPELINE), {
      version: 1,
      changes: [
        {
          id: 'chg00001',
          kind: 'parameters',
          summary: 'Made the notes bold',
          request: 'Tone: Calm → Bold',
          files: [{ path: 'preferences.md', change: 'modified' }],
          at: 1,
          agentId: 'claude',
          tier: 'fast',
          usage: null,
          commit: '0123456789abcdef0123456789abcdef01234567',
          undone: false,
          undoCommit: null,
        },
      ],
    });
    const [old] = listChanges(deps.dataDir, PIPELINE);
    expect(old).toMatchObject({ id: 'chg00001', kind: 'parameters', canUndo: true });
    expect(old).not.toHaveProperty('by');
    expect(existsSync(changesFile(deps.dataDir, PIPELINE))).toBe(true);
  });
});
