import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AgentAdapter } from '@dashagent/agents';
import type { EditResult, EditableFile, FileDiff, PendingReview, PipelineChange, PipelineDetail, SafetyState } from '@dashagent/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallOrigin, ServiceContext } from '../../context';
import { jobFile } from '../../dashboards/edits';
import { createService } from '../../service';
import { defaultSettings, type SettingsStore } from '../../settings';
import { noteAppWrite } from './app-writes';
import { createEditingService } from './index';
import { snapshotTurn, sweepTurn } from './sweep';

const SAMPLE = fileURLToPath(new URL('../../../../../packages/pipeline/examples/sample', import.meta.url));

/** No test here runs an agent. */
const idleAdapter: AgentAdapter = {
  id: 'claude',
  name: 'Fake Claude',
  detect: async () => ({ installed: true, path: 'fake', version: '1', source: 'user' as const }),
  inspect: async () => ({ auth: { state: 'signedIn', method: null, plan: null }, providers: [], usage: null, models: [] }),
  defaultTiers: () => ({ strong: 'big', standard: 'mid', fast: 'small' }),
  installScript: () => null,
  signInScript: () => null,
  start: async () => {
    throw new Error('No agent runs in these tests.');
  },
};

let base: string;
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'dash-editing-'));
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function memorySettings(): SettingsStore {
  let current = defaultSettings();
  return { get: () => current, update: async (change) => (current = change(current)) };
}

const CHAT: CallOrigin = { by: 'chat' };
const DASHBOARD: CallOrigin = { by: 'dashboard' };

async function open() {
  const service = createService({
    onShutdown: () => {},
    emit: () => {},
    dataDir: join(base, 'data'),
    pipelinesDir: join(base, 'pipelines'),
    settings: memorySettings(),
    keychain: { get: async () => null, set: async () => {}, delete: async () => {} },
    launchTerminal: async (command) => ({ started: false, command, error: 'test' }),
    adapters: () => [idleAdapter],
  });
  const call = <T>(method: string, params: unknown, origin?: CallOrigin) => service.call(method as never, params as never, origin) as Promise<T>;
  const source = join(base, 'source');
  cpSync(SAMPLE, source, { recursive: true });
  writeFileSync(join(source, 'CLAUDE.md'), '# generated\n');
  const pipeline = await call<PipelineDetail>('pipelines.add', { path: source });
  const edit = (ops: unknown[], origin?: CallOrigin, extra: object = {}) => call<EditResult>('pipelines.edit', { pipelineId: pipeline.id, ops, ...extra }, origin);
  const changes = () => call<PipelineChange[]>('pipelines.changes', { pipelineId: pipeline.id });
  return { service, call, pipeline, folder: pipeline.folder, edit, changes };
}

function hashes(dir: string, root = dir, into: Record<string, string> = {}): Record<string, string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) hashes(path, root, into);
    else into[relative(root, path).replaceAll('\\', '/')] = createHash('sha256').update(readFileSync(path)).digest('hex');
  }
  return into;
}

const read = (folder: string, path: string) => readFileSync(join(folder, path), 'utf8');
const write = (folder: string, path: string, text: string) => {
  mkdirSync(dirname(join(folder, path)), { recursive: true });
  writeFileSync(join(folder, path), text);
};

/** Reads until `done` holds, for about 10 s. */
async function waitFor<T>(next: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
  let value = await next();
  for (let i = 0; i < 200 && !done(value); i++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    value = await next();
  }
  return value;
}

const NEW_DRAFT = { op: 'agent.set', name: 'draft', agent: { instructions: 'Write a shorter draft.' } };

describe('pipelines.edit from the app', () => {
  it('refuses a raw pipeline.yaml that does not load, with file and line, and writes nothing', async () => {
    const { service, folder, edit, changes } = await open();
    const before = hashes(folder);
    const broken = read(folder, 'pipeline.yaml').replace('  - agent: draft', '  - agent: drafter');
    const result = await edit([{ op: 'file.write', path: 'pipeline.yaml', text: broken }]);
    expect(result).toEqual({ status: 'refused', problems: [{ file: 'pipeline.yaml', line: 15, message: 'There is no agents/drafter.md for this step.' }] });
    expect(await edit([{ op: 'file.write', path: 'pipeline.yaml', text: 'name: [unclosed\n' }])).toMatchObject({ status: 'refused', problems: [{ file: 'pipeline.yaml', line: expect.any(Number) }] });
    expect(await edit([{ op: 'file.write', path: 'CLAUDE.md', text: 'x' }])).toMatchObject({ status: 'refused', problems: [{ file: 'CLAUDE.md' }] });
    expect(hashes(folder)).toEqual(before);
    expect(await changes()).toEqual([]);
    await service.closeAll();
  }, 60_000);

  it('saves an edit as one change you can undo, and refuses a dashboard and a save during an edit job', async () => {
    const { service, call, pipeline, folder, edit, changes } = await open();
    const before = hashes(folder);
    const result = await edit([NEW_DRAFT, { op: 'step.toggle', workflow: 'default', index: 0, enabled: false }]);
    expect(result).toMatchObject({ status: 'applied', change: { kind: 'edit', by: 'you', summary: 'Changed the agent draft; Turned off ideas in default' } });
    expect(read(folder, 'agents/draft.md')).toContain('Write a shorter draft.');
    expect(read(folder, 'pipeline.yaml')).toContain('enabled: false');
    const [change] = await changes();
    expect(change?.files.map((file) => file.path).sort()).toEqual(['agents/draft.md', 'pipeline.yaml']);
    const diff = await call<FileDiff[]>('pipelines.changeDiff', { pipelineId: pipeline.id, changeId: change!.id });
    expect(diff.find((file) => file.path === 'agents/draft.md')).toMatchObject({ change: 'modified', after: expect.stringContaining('shorter') });
    await call('pipelines.undoChange', { pipelineId: pipeline.id, changeId: change!.id });
    expect(hashes(folder)).toEqual(before);

    expect(await edit([{ op: 'rules.set', rules: ['Keep it short.'] }])).toMatchObject({ status: 'applied', change: { kind: 'rules' } });
    await expect(edit([NEW_DRAFT], DASHBOARD)).rejects.toThrow("A dashboard can't edit");
    writeFileSync(jobFile(join(base, 'data'), pipeline.id), JSON.stringify({ status: 'working' }));
    await expect(edit([NEW_DRAFT])).rejects.toThrow('An agent is editing this pipeline; wait or stop it.');
    rmSync(jobFile(join(base, 'data'), pipeline.id));
    await service.closeAll();
  }, 60_000);

  it('asks to confirm a removed gate, and the confirmed save re-pins the safety settings', async () => {
    const { service, call, pipeline, folder, edit } = await open();
    const before = hashes(folder);
    const asked = await edit([{ op: 'step.remove', workflow: 'default', index: 2 }]);
    expect(asked).toMatchObject({ status: 'needsConfirm', schedules: [] });
    expect(asked.status === 'needsConfirm' && asked.safety.length).toBeGreaterThan(0);
    expect(hashes(folder)).toEqual(before);

    expect(await edit([{ op: 'step.remove', workflow: 'default', index: 2 }], undefined, { confirmSafety: true })).toMatchObject({ status: 'applied' });
    expect(read(folder, 'pipeline.yaml')).not.toContain('Publish the note');
    expect((await call<SafetyState>('pipelines.safety', { pipelineId: pipeline.id })).changes).toEqual([]);
    await service.closeAll();
  }, 60_000);

  it("lists a pre-approved schedule whose target the edit changes", async () => {
    const { service, pipeline, folder } = await open();
    const schedule = (id: string, title: string, paused: boolean) => ({
      id,
      pipelineId: pipeline.id,
      title,
      target: { workflow: 'default', inputs: {}, record: null },
      preApproved: true,
      preApprovalPaused: paused,
    });
    // The schedules service is stubbed: everything else goes to the real orchestrator.
    const context = {
      dataDir: join(base, 'data'),
      emit: () => {},
      call: (method: string, params: unknown, origin?: CallOrigin) =>
        method === 'schedules.list' ? Promise.resolve([schedule('sched001', 'Daily notes', false), schedule('sched002', 'Paused one', true)]) : service.call(method as never, params as never, origin),
    } as unknown as ServiceContext;
    const editing = createEditingService(context);
    const before = hashes(folder);
    const result = await editing['pipelines.edit']({ pipelineId: pipeline.id, ops: [NEW_DRAFT as never] });
    expect(result).toEqual({ status: 'needsConfirm', safety: [], schedules: ['Daily notes'] });
    expect(hashes(folder)).toEqual(before);
    expect(await editing['pipelines.edit']({ pipelineId: pipeline.id, ops: [NEW_DRAFT as never], confirmSafety: true })).toMatchObject({ status: 'applied' });
    await service.closeAll();
  }, 60_000);
});

describe('chat edits wait for review', () => {
  it('parks a chat edit until Keep, which records a chat change and never re-pins', async () => {
    const { service, call, pipeline, folder, edit, changes } = await open();
    const before = hashes(folder);
    const result = await edit([NEW_DRAFT, { op: 'step.remove', workflow: 'default', index: 2 }], CHAT, { confirmSafety: true });
    expect(result.status).toBe('review');
    const review = (result as { review: PendingReview }).review;
    expect(review).toMatchObject({ source: 'edit', state: 'pending', changeId: null, files: [{ path: 'agents/draft.md', change: 'modified' }, { path: 'pipeline.yaml', change: 'modified' }] });
    expect(review.safety.length).toBeGreaterThan(0);
    expect(hashes(folder)).toEqual(before);
    expect(await changes()).toEqual([]);
    expect(await call<PendingReview[]>('pipelines.reviews', { pipelineId: pipeline.id })).toEqual([review]);
    const diff = await call<FileDiff[]>('pipelines.reviewDiff', { reviewId: review.id });
    expect(diff[0]).toMatchObject({ path: 'agents/draft.md', before: expect.stringContaining('draft'), after: expect.stringContaining('shorter') });

    await expect(call('pipelines.review', { reviewId: review.id, keep: true }, DASHBOARD)).rejects.toThrow("A dashboard can't");
    const kept = await call<PendingReview>('pipelines.review', { reviewId: review.id, keep: true }, CHAT);
    expect(kept).toMatchObject({ state: 'kept', changeId: expect.any(String) });
    expect(read(folder, 'agents/draft.md')).toContain('Write a shorter draft.');
    const [change] = await changes();
    expect(change).toMatchObject({ id: kept.changeId, kind: 'chat', by: 'chat' });
    // Keep never re-pins: the removed gate still waits for the app's card.
    expect((await call<SafetyState>('pipelines.safety', { pipelineId: pipeline.id })).changes.length).toBeGreaterThan(0);
    await expect(call('pipelines.review', { reviewId: review.id, keep: false })).rejects.toThrow('kept already');
    await service.closeAll();
  }, 60_000);

  it("leaves the folder as it is on Discard, and refuses Keep once a reviewed file changed", async () => {
    const { service, call, pipeline, folder, edit } = await open();
    const before = hashes(folder);
    const first = (await edit([NEW_DRAFT], CHAT)) as { review: PendingReview };
    expect(await call<PendingReview>('pipelines.review', { reviewId: first.review.id, keep: false })).toMatchObject({ state: 'discarded', changeId: null });
    expect(hashes(folder)).toEqual(before);

    const second = (await edit([NEW_DRAFT], CHAT)) as { review: PendingReview };
    write(folder, 'agents/draft.md', 'Edited by hand meanwhile.\n');
    await expect(call('pipelines.review', { reviewId: second.review.id, keep: true })).rejects.toThrow('agents/draft.md changed since this edit was made');
    expect(read(folder, 'agents/draft.md')).toBe('Edited by hand meanwhile.\n');
    const listed = await call<PendingReview[]>('pipelines.reviews', { pipelineId: pipeline.id });
    expect(listed.map((review) => [review.id, review.state])).toEqual([[second.review.id, 'pending'], [first.review.id, 'discarded']]);
    await service.closeAll();
  }, 60_000);
});

describe('the after-turn sweep', () => {
  it("parks the agent's direct writes as a review and restores the files until Keep", async () => {
    const { service, call, pipeline, folder } = await open();
    const original = read(folder, 'agents/draft.md');
    const snapshot = snapshotTurn(pipeline.id, folder);
    write(folder, 'agents/draft.md', 'The agent rewrote this.\n');
    write(folder, 'agents/extra.md', 'A new agent.\n');
    write(folder, 'notes/output.md', 'Outputs are not swept.\n');
    const review = await sweepTurn({ dataDir: join(base, 'data'), emit: () => {} }, snapshot);
    expect(review).toMatchObject({ source: 'sweep', state: 'pending', files: [{ path: 'agents/draft.md', change: 'modified' }, { path: 'agents/extra.md', change: 'added' }] });
    expect(read(folder, 'agents/draft.md')).toBe(original);
    expect(existsSync(join(folder, 'agents/extra.md'))).toBe(false);
    expect(read(folder, 'notes/output.md')).toBe('Outputs are not swept.\n');

    await call('pipelines.review', { reviewId: review!.id, keep: true });
    expect(read(folder, 'agents/draft.md')).toBe('The agent rewrote this.\n');
    expect(read(folder, 'agents/extra.md')).toBe('A new agent.\n');
    await service.closeAll();
  }, 60_000);

  it('leaves out a rule job’s write, an editor save and a dashboard write made during the turn', async () => {
    const { service, call, pipeline, folder, edit } = await open();
    const snapshot = snapshotTurn(pipeline.id, folder);
    // A rule job writes rules.md and notes it.
    noteAppWrite(pipeline.id, ['rules.md']);
    write(folder, 'rules.md', '# Rules\n\n- Learned.\n');
    expect(await edit([{ op: 'agent.set', name: 'ideas', agent: { instructions: 'Saved in the editor.' } }])).toMatchObject({ status: 'applied' });
    await call('dashboards.call', { pipelineId: pipeline.id, method: 'files.write', params: { path: 'scripts/tally.mjs', text: 'console.log(1)\n' } });
    write(folder, 'agents/draft.md', 'The agent rewrote this.\n');

    const review = await sweepTurn({ dataDir: join(base, 'data'), emit: () => {} }, snapshot);
    expect(review?.files).toEqual([{ path: 'agents/draft.md', change: 'modified' }]);
    expect(read(folder, 'rules.md')).toBe('# Rules\n\n- Learned.\n');
    expect(read(folder, 'agents/ideas.md')).toContain('Saved in the editor.');
    expect(read(folder, 'scripts/tally.mjs')).toBe('console.log(1)\n');
    expect(await sweepTurn({ dataDir: join(base, 'data'), emit: () => {} }, snapshotTurn(pipeline.id, folder))).toBeNull();
    await service.closeAll();
  }, 60_000);
});

describe("a dashboard's file writes", () => {
  it('gathers writes within 60 s into one change, which undo reverts', async () => {
    const { service, call, pipeline, folder, changes } = await open();
    const before = hashes(folder);
    const dash = (path: string, text: string) => call('dashboards.call', { pipelineId: pipeline.id, method: 'files.write', params: { path, text } });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await dash('data/a.json', '[1]');
    await vi.advanceTimersByTimeAsync(30_000);
    await dash('data/a.json', '[1,2]');
    await dash('agents/ideas.md', 'Changed by the dashboard.\n');
    await vi.advanceTimersByTimeAsync(59_000);
    expect(await changes()).toEqual([]);
    await vi.advanceTimersByTimeAsync(2_000);
    vi.useRealTimers();

    const recorded = await waitFor(changes, (list) => list.length > 0);
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({ kind: 'dashboardFiles', by: 'dashboard', files: [{ path: 'agents/ideas.md', change: 'modified' }, { path: 'data/a.json', change: 'added' }] });
    await call('pipelines.undoChange', { pipelineId: pipeline.id, changeId: recorded[0]!.id });
    expect(hashes(folder)).toEqual(before);
    await service.closeAll();
  }, 60_000);
});

describe("a dashboard's file writes before a run", () => {
  it('become their own change before the run starts, instead of joining its commit', async () => {
    const { service, call, pipeline, folder, changes } = await open();
    write(folder, 'scripts/hello.mjs', "console.log('RESULT: hello')\n");
    await call('dashboards.call', { pipelineId: pipeline.id, method: 'files.write', params: { path: 'data/a.json', text: '[1]' } });
    await call('runs.script', { pipelineId: pipeline.id, path: 'scripts/hello.mjs' });

    const recorded = await waitFor(changes, (list) => list.length > 0);
    expect(recorded[0]).toMatchObject({ kind: 'dashboardFiles', by: 'dashboard', files: [{ path: 'data/a.json', change: 'added' }] });
    await service.closeAll();
  }, 60_000);
});

describe('files and agents for the editor', () => {
  it('lists files with why some are read only, and shows an agent with the workflows using it', async () => {
    const { service, call, pipeline, folder } = await open();
    writeFileSync(join(folder, 'image.bin'), Buffer.from([1, 0, 2]));
    const files = await call<EditableFile[]>('pipelines.files', { pipelineId: pipeline.id });
    const reason = (path: string) => files.find((file) => file.path === path)?.readOnly;
    expect(reason('pipeline.yaml')).toBeNull();
    expect(reason('CLAUDE.md')).toContain('generates');
    expect(reason('image.bin')).toBe('A binary file.');
    expect(await call('pipelines.readFile', { pipelineId: pipeline.id, path: 'image.bin' })).toMatchObject({ text: '', readOnly: 'A binary file.' });
    expect(await call('pipelines.readFile', { pipelineId: pipeline.id, path: 'agents/draft.md' })).toMatchObject({ text: read(folder, 'agents/draft.md'), readOnly: null });
    expect(await call('pipelines.agent', { pipelineId: pipeline.id, name: 'publish' })).toMatchObject({ name: 'publish', file: 'agents/publish.md', usedBy: ['default'] });

    // A rename moves the bytes as they are, even ones that aren't UTF-8.
    writeFileSync(join(folder, 'raw.dat'), Buffer.from([0xff, 0x00, 0x41]));
    expect(await call('pipelines.edit', { pipelineId: pipeline.id, ops: [{ op: 'file.rename', from: 'raw.dat', to: 'data/raw.dat' }] })).toMatchObject({ status: 'applied' });
    expect(readFileSync(join(folder, 'data', 'raw.dat'))).toEqual(Buffer.from([0xff, 0x00, 0x41]));
    expect(existsSync(join(folder, 'raw.dat'))).toBe(false);
    await service.closeAll();
  }, 60_000);
});
