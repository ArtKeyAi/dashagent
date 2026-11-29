import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AgentAdapter } from '@dashagent/agents';
import { GENERATED_START, loadSuite, writeGenerated } from '@dashagent/suite';
import type { EditResult, EditableFile, FileDiff, PendingReview, SuiteChange, SuiteDefinition, SuiteDetail, SafetyState } from '@dashagent/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallOrigin, ServiceContext } from '../../context';
import { jobFile } from '../../dashboards/edits';
import { createService } from '../../service';
import { defaultSettings, type SettingsStore } from '../../settings';
import { noteAppWrite } from './app-writes';
import { createEditingService } from './index';
import { snapshotTurn, sweepTurn } from './sweep';

const SAMPLE = fileURLToPath(new URL('../../../../../packages/suite/examples/sample', import.meta.url));

/** No test here runs an agent: a run started here fails at once. */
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
    suitesDir: join(base, 'suites'),
    settings: memorySettings(),
    keychain: { get: async () => null, set: async () => {}, delete: async () => {} },
    launchTerminal: async (command) => ({ started: false, command, error: 'test' }),
    adapters: () => [idleAdapter],
  });
  const call = <T>(method: string, params: unknown, origin?: CallOrigin) => service.call(method as never, params as never, origin) as Promise<T>;
  const source = join(base, 'source');
  cpSync(SAMPLE, source, { recursive: true });
  writeFileSync(join(source, 'CLAUDE.md'), '# generated\n');
  // AGENTS.md starts with its generated section current, so an edit only rewrites it when it changes what it lists.
  const loaded = await loadSuite(source);
  if (loaded.ok) writeFileSync(join(source, 'AGENTS.md'), writeGenerated(readFileSync(join(source, 'AGENTS.md'), 'utf8'), loaded.suite));
  const suite = await call<SuiteDetail>('suites.add', { path: source });
  const edit = (ops: unknown[], origin?: CallOrigin, extra: object = {}) => call<EditResult>('suites.edit', { suiteId: suite.id, ops, ...extra }, origin);
  const changes = () => call<SuiteChange[]>('suites.changes', { suiteId: suite.id });
  return { service, call, suite, folder: suite.folder, edit, changes };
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
/** A raw suite.yaml save that drops the publish subagent's policy, and with it its gate. */
const noGate = (folder: string) => ({ op: 'file.write', path: 'suite.yaml', text: read(folder, 'suite.yaml').replace(/^agents:[\s\S]*?(?=^outputs:)/m, '') });

describe('suites.edit from the app', () => {
  it('refuses a raw suite.yaml that does not load, with file and line, and writes nothing', async () => {
    const { service, folder, edit, changes } = await open();
    const before = hashes(folder);
    const broken = read(folder, 'suite.yaml').replace('  publish:', '  publisher:');
    const result = await edit([{ op: 'file.write', path: 'suite.yaml', text: broken }]);
    expect(result).toEqual({ status: 'refused', problems: [{ file: 'suite.yaml', line: 14, message: 'There is no agents/publisher.md.' }] });
    expect(await edit([{ op: 'file.write', path: 'suite.yaml', text: 'name: [unclosed\n' }])).toMatchObject({ status: 'refused', problems: [{ file: 'suite.yaml', line: expect.any(Number) }] });
    expect(await edit([{ op: 'file.write', path: 'CLAUDE.md', text: 'x' }])).toMatchObject({ status: 'refused', problems: [{ file: 'CLAUDE.md' }] });
    expect(hashes(folder)).toEqual(before);
    expect(await changes()).toEqual([]);
    await service.closeAll();
  }, 60_000);

  it('saves an edit as one change you can undo, and refuses a dashboard and a save during an edit job', async () => {
    const { service, call, suite, folder, edit, changes } = await open();
    const before = hashes(folder);
    const result = await edit([NEW_DRAFT, { op: 'workflow.set', id: 'short', workflow: { title: 'Short note', instructions: 'Have draft write a short note.' } }]);
    expect(result).toMatchObject({ status: 'applied', change: { kind: 'edit', by: 'you', summary: 'Changed the agent draft; Added the workflow short' } });
    expect(read(folder, 'agents/draft.md')).toContain('Write a shorter draft.');
    expect(read(folder, 'suite.yaml')).toContain('Have draft write a short note.');
    const [change] = await changes();
    // M6d: the new workflow joins AGENTS.md's generated section; the prose before it stays.
    expect(change?.files.map((file) => file.path).sort()).toEqual(['AGENTS.md', 'agents/draft.md', 'suite.yaml']);
    const prose = (text: string) => text.slice(0, text.indexOf(GENERATED_START));
    expect(prose(read(folder, 'AGENTS.md'))).toBe(prose(readFileSync(join(base, 'source', 'AGENTS.md'), 'utf8')));
    expect(read(folder, 'AGENTS.md')).toContain('`short` (Short note)');
    const diff = await call<FileDiff[]>('suites.changeDiff', { suiteId: suite.id, changeId: change!.id });
    expect(diff.find((file) => file.path === 'agents/draft.md')).toMatchObject({ change: 'modified', after: expect.stringContaining('shorter') });
    await call('suites.undoChange', { suiteId: suite.id, changeId: change!.id });
    expect(hashes(folder)).toEqual(before);

    expect(await edit([{ op: 'rules.set', rules: ['Keep it short.'] }])).toMatchObject({ status: 'applied', change: { kind: 'rules' } });
    await expect(edit([NEW_DRAFT], DASHBOARD)).rejects.toThrow("A dashboard can't edit");
    writeFileSync(jobFile(join(base, 'data'), suite.id), JSON.stringify({ status: 'working' }));
    await expect(edit([NEW_DRAFT])).rejects.toThrow('An agent is editing this suite; wait or stop it.');
    rmSync(jobFile(join(base, 'data'), suite.id));
    await service.closeAll();
  }, 60_000);

  it('asks to confirm a removed gate, and the confirmed save re-pins the safety settings', async () => {
    const { service, call, suite, folder, edit } = await open();
    const before = hashes(folder);
    const asked = await edit([noGate(folder)]);
    expect(asked).toMatchObject({ status: 'needsConfirm', schedules: [] });
    expect(asked.status === 'needsConfirm' && asked.safety.length).toBeGreaterThan(0);
    expect(hashes(folder)).toEqual(before);

    expect(await edit([noGate(folder)], undefined, { confirmSafety: true })).toMatchObject({ status: 'applied' });
    expect(read(folder, 'suite.yaml')).not.toContain('Publish the note');
    expect((await call<SafetyState>('suites.safety', { suiteId: suite.id })).changes).toEqual([]);
    await service.closeAll();
  }, 60_000);

  it("lists a pre-approved schedule whose target the edit changes", async () => {
    const { service, suite, folder } = await open();
    const schedule = (id: string, title: string, paused: boolean) => ({
      id,
      suiteId: suite.id,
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
    const result = await editing['suites.edit']({ suiteId: suite.id, ops: [NEW_DRAFT as never] });
    expect(result).toEqual({ status: 'needsConfirm', safety: [], schedules: ['Daily notes'] });
    expect(hashes(folder)).toEqual(before);
    expect(await editing['suites.edit']({ suiteId: suite.id, ops: [NEW_DRAFT as never], confirmSafety: true })).toMatchObject({ status: 'applied' });
    await service.closeAll();
  }, 60_000);
});

describe('M6d edit ops through the service', () => {
  it('rewrites the generated section on every edit, keeps the prose, reads the definition back, and asks to confirm a tool class', async () => {
    const { service, call, suite, folder, edit } = await open();
    const sop = (await call<SuiteDefinition>('suites.definition', { suiteId: suite.id })).sop!;
    expect(sop).not.toContain(GENERATED_START);
    expect(read(folder, 'AGENTS.md').startsWith(sop.trimEnd())).toBe(true);

    const added = await edit([
      { op: 'file.write', path: 'helpers/check.mjs', text: 'console.log("{}")\n' },
      { op: 'action.set', name: 'check-note', action: { title: 'Check a note', run: 'helpers/check.mjs', quick: true } },
    ], undefined, { confirmSafety: true }); // Every action is pinned.
    expect(added).toMatchObject({ status: 'applied', change: { summary: 'Added helpers/check.mjs; Added the action check-note' } });
    expect(read(folder, 'AGENTS.md').startsWith(sop.trimEnd())).toBe(true);
    expect(read(folder, 'AGENTS.md')).toContain('- `check-note` (Check a note): quick.');
    const definition = await call<SuiteDefinition>('suites.definition', { suiteId: suite.id });
    expect(definition).toMatchObject({ sop, outputs: ['notes/**'], actions: [{ name: 'check-note', kind: 'script', run: 'helpers/check.mjs', quick: true, timeoutSeconds: 600 }] });

    // The SOP's prose changes; the section stays after it, rewritten.
    expect(await edit([{ op: 'sop.set', text: `${sop.trimEnd()}\n4. Say done.\n` }])).toMatchObject({ status: 'applied' });
    expect(read(folder, 'AGENTS.md')).toMatch(/4\. Say done\.\n\n<!-- dashagent:generated -->[\s\S]*`check-note`[\s\S]*<!-- \/dashagent:generated -->\n$/);

    // A tool's class is a safety change: the app confirms it; the chat's review lists it.
    const withCrm = read(folder, 'suite.yaml').replace('outputs:', 'mcp:\n  crm: { title: The CRM, required: false }\noutputs:');
    expect(await edit([{ op: 'file.write', path: 'suite.yaml', text: withCrm }], undefined, { confirmSafety: true })).toMatchObject({ status: 'applied' });
    const send = { op: 'tool.set', server: 'crm', tool: 'search', override: { gate: { kind: 'send' } } };
    expect(await edit([send])).toMatchObject({ status: 'needsConfirm', safety: [expect.objectContaining({ what: expect.stringContaining('search') })] });
    const reviewed = await edit([send], CHAT);
    expect(reviewed.status === 'review' && reviewed.review.safety.length).toBeGreaterThan(0);
    expect(await edit([send], undefined, { confirmSafety: true })).toMatchObject({ status: 'applied' });
    expect((await call<SuiteDefinition>('suites.definition', { suiteId: suite.id })).mcp).toEqual([
      { name: 'crm', title: 'The CRM', declared: true, inSuite: false, tools: { search: { gate: { kind: 'send', label: null, cost: null } } } },
    ]);
    await service.closeAll();
  }, 60_000);
});

describe('chat edits wait for review', () => {
  it('parks a chat edit until Keep, which records a chat change and never re-pins', async () => {
    const { service, call, suite, folder, edit, changes } = await open();
    const before = hashes(folder);
    const result = await edit([NEW_DRAFT, noGate(folder)], CHAT, { confirmSafety: true });
    expect(result.status).toBe('review');
    const review = (result as { review: PendingReview }).review;
    expect(review).toMatchObject({ source: 'edit', state: 'pending', changeId: null, files: [{ path: 'agents/draft.md', change: 'modified' }, { path: 'suite.yaml', change: 'modified' }] });
    expect(review.safety.length).toBeGreaterThan(0);
    expect(hashes(folder)).toEqual(before);
    expect(await changes()).toEqual([]);
    expect(await call<PendingReview[]>('suites.reviews', { suiteId: suite.id })).toEqual([review]);
    const diff = await call<FileDiff[]>('suites.reviewDiff', { reviewId: review.id });
    expect(diff[0]).toMatchObject({ path: 'agents/draft.md', before: expect.stringContaining('draft'), after: expect.stringContaining('shorter') });

    await expect(call('suites.review', { reviewId: review.id, keep: true }, DASHBOARD)).rejects.toThrow("A dashboard can't");
    const kept = await call<PendingReview>('suites.review', { reviewId: review.id, keep: true }, CHAT);
    expect(kept).toMatchObject({ state: 'kept', changeId: expect.any(String) });
    expect(read(folder, 'agents/draft.md')).toContain('Write a shorter draft.');
    const [change] = await changes();
    expect(change).toMatchObject({ id: kept.changeId, kind: 'chat', by: 'chat' });
    // Keep never re-pins: the removed gate still waits for the app's card.
    expect((await call<SafetyState>('suites.safety', { suiteId: suite.id })).changes.length).toBeGreaterThan(0);
    await expect(call('suites.review', { reviewId: review.id, keep: false })).rejects.toThrow('kept already');
    await service.closeAll();
  }, 60_000);

  it("leaves the folder as it is on Discard, and refuses Keep once a reviewed file changed", async () => {
    const { service, call, suite, folder, edit } = await open();
    const before = hashes(folder);
    const first = (await edit([NEW_DRAFT], CHAT)) as { review: PendingReview };
    expect(await call<PendingReview>('suites.review', { reviewId: first.review.id, keep: false })).toMatchObject({ state: 'discarded', changeId: null });
    expect(hashes(folder)).toEqual(before);

    const second = (await edit([NEW_DRAFT], CHAT)) as { review: PendingReview };
    write(folder, 'agents/draft.md', 'Edited by hand meanwhile.\n');
    await expect(call('suites.review', { reviewId: second.review.id, keep: true })).rejects.toThrow('agents/draft.md changed since this edit was made');
    expect(read(folder, 'agents/draft.md')).toBe('Edited by hand meanwhile.\n');
    const listed = await call<PendingReview[]>('suites.reviews', { suiteId: suite.id });
    expect(listed.map((review) => [review.id, review.state])).toEqual([[second.review.id, 'pending'], [first.review.id, 'discarded']]);
    await service.closeAll();
  }, 60_000);
});

describe('the after-turn sweep', () => {
  it("parks the agent's direct writes as a review and restores the files until Keep", async () => {
    const { service, call, suite, folder } = await open();
    const original = read(folder, 'agents/draft.md');
    const snapshot = snapshotTurn(suite.id, folder);
    write(folder, 'agents/draft.md', 'The agent rewrote this.\n');
    write(folder, 'agents/extra.md', 'A new agent.\n');
    write(folder, 'notes/output.md', 'Outputs are not swept.\n');
    const review = await sweepTurn({ dataDir: join(base, 'data'), emit: () => {} }, snapshot);
    expect(review).toMatchObject({ source: 'sweep', state: 'pending', files: [{ path: 'agents/draft.md', change: 'modified' }, { path: 'agents/extra.md', change: 'added' }] });
    expect(read(folder, 'agents/draft.md')).toBe(original);
    expect(existsSync(join(folder, 'agents/extra.md'))).toBe(false);
    expect(read(folder, 'notes/output.md')).toBe('Outputs are not swept.\n');

    await call('suites.review', { reviewId: review!.id, keep: true });
    expect(read(folder, 'agents/draft.md')).toBe('The agent rewrote this.\n');
    expect(read(folder, 'agents/extra.md')).toBe('A new agent.\n');
    await service.closeAll();
  }, 60_000);

  it('leaves out a rule job’s write, an editor save and a dashboard write made during the turn', async () => {
    const { service, call, suite, folder, edit } = await open();
    const snapshot = snapshotTurn(suite.id, folder);
    // A rule job writes rules.md and notes it.
    noteAppWrite(suite.id, ['rules.md']);
    write(folder, 'rules.md', '# Rules\n\n- Learned.\n');
    expect(await edit([{ op: 'agent.set', name: 'ideas', agent: { instructions: 'Saved in the editor.' } }])).toMatchObject({ status: 'applied' });
    await call('dashboards.call', { suiteId: suite.id, method: 'files.write', params: { path: 'scripts/tally.mjs', text: 'console.log(1)\n' } });
    write(folder, 'agents/draft.md', 'The agent rewrote this.\n');

    const review = await sweepTurn({ dataDir: join(base, 'data'), emit: () => {} }, snapshot);
    expect(review?.files).toEqual([{ path: 'agents/draft.md', change: 'modified' }]);
    expect(read(folder, 'rules.md')).toBe('# Rules\n\n- Learned.\n');
    expect(read(folder, 'agents/ideas.md')).toContain('Saved in the editor.');
    expect(read(folder, 'scripts/tally.mjs')).toBe('console.log(1)\n');
    expect(await sweepTurn({ dataDir: join(base, 'data'), emit: () => {} }, snapshotTurn(suite.id, folder))).toBeNull();
    await service.closeAll();
  }, 60_000);
});

describe("a dashboard's file writes", () => {
  it('gathers writes within 60 s into one change, which undo reverts', async () => {
    const { service, call, suite, folder, changes } = await open();
    const before = hashes(folder);
    const dash = (path: string, text: string) => call('dashboards.call', { suiteId: suite.id, method: 'files.write', params: { path, text } });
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
    await call('suites.undoChange', { suiteId: suite.id, changeId: recorded[0]!.id });
    expect(hashes(folder)).toEqual(before);
    await service.closeAll();
  }, 60_000);
});

describe("a dashboard's file writes before a run", () => {
  it('become their own change before the run starts, instead of joining its commit', async () => {
    const { service, call, suite, folder, changes } = await open();
    await call('dashboards.call', { suiteId: suite.id, method: 'files.write', params: { path: 'data/a.json', text: '[1]' } });
    await call('runs.start', { suiteId: suite.id, inputs: {} });

    const recorded = await waitFor(changes, (list) => list.length > 0);
    expect(recorded[0]).toMatchObject({ kind: 'dashboardFiles', by: 'dashboard', files: [{ path: 'data/a.json', change: 'added' }] });
    await service.closeAll();
  }, 60_000);
});

describe('files and agents for the editor', () => {
  it('lists files with why some are read only, and shows an agent with the saved tasks that name it', async () => {
    const { service, call, suite, folder } = await open();
    writeFileSync(join(folder, 'image.bin'), Buffer.from([1, 0, 2]));
    const files = await call<EditableFile[]>('suites.files', { suiteId: suite.id });
    const reason = (path: string) => files.find((file) => file.path === path)?.readOnly;
    expect(reason('suite.yaml')).toBeNull();
    expect(reason('CLAUDE.md')).toContain('generates');
    expect(reason('image.bin')).toBe('A binary file.');
    expect(await call('suites.readFile', { suiteId: suite.id, path: 'image.bin' })).toMatchObject({ text: '', readOnly: 'A binary file.' });
    expect(await call('suites.readFile', { suiteId: suite.id, path: 'agents/draft.md' })).toMatchObject({ text: read(folder, 'agents/draft.md'), readOnly: null });
    expect(await call('suites.agent', { suiteId: suite.id, name: 'publish' })).toMatchObject({ name: 'publish', file: 'agents/publish.md', usedBy: [] });

    // A rename moves the bytes as they are, even ones that aren't UTF-8.
    writeFileSync(join(folder, 'raw.dat'), Buffer.from([0xff, 0x00, 0x41]));
    expect(await call('suites.edit', { suiteId: suite.id, ops: [{ op: 'file.rename', from: 'raw.dat', to: 'data/raw.dat' }] })).toMatchObject({ status: 'applied' });
    expect(readFileSync(join(folder, 'data', 'raw.dat'))).toEqual(Buffer.from([0xff, 0x00, 0x41]));
    expect(existsSync(join(folder, 'raw.dat'))).toBe(false);
    await service.closeAll();
  }, 60_000);
});
