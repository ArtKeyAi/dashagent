import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PipelineChange, PipelineDetail } from '@dashagent/types';
import { templateFiles } from '@dashagent/dashboard/assets';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createService } from '../service';
import { defaultSettings, type SettingsStore } from '../settings';
import { isOldTemplateDashboard, retireMarker, retireOldDashboards } from './retire';

const SAMPLE = fileURLToPath(new URL('../../../../packages/pipeline/examples/sample', import.meta.url));
const SEO = fileURLToPath(new URL('../../../../packages/pipeline/examples/seo', import.meta.url));

/** The App.tsx every Create wrote before M6b (the generic template, as of `327e31f`). */
const OLD_APP = `import { Pages, StatusDot, useApprovals, usePipeline } from '@dashagent/dashboard';
import { DataPage } from './pages/Data';
import { HistoryPage } from './pages/History';
import { OutputsPage } from './pages/Outputs';
import { Overview } from './pages/Overview';
import { ParametersPage } from './pages/Parameters';

export default function App() {
  const pipeline = usePipeline().data;
  const waiting = (useApprovals().data?.length ?? 0) > 0;
  return (
    <Pages
      pages={[
        { id: 'overview', title: 'Overview', content: <Overview />, badge: waiting ? <StatusDot tone="waiting" /> : undefined },
        { id: 'outputs', title: 'Outputs', content: <OutputsPage /> },
        { id: 'data', title: 'Data', content: <DataPage />, hidden: !pipeline || pipeline.collections.length === 0 },
        { id: 'history', title: 'History', content: <HistoryPage /> },
        { id: 'parameters', title: 'Parameters', content: <ParametersPage />, hidden: !pipeline || pipeline.parameters.length === 0 },
      ]}
    />
  );
}
`;
/** A Create that kept the template's pages and added one of its own still counts as old. */
const OLD_TAILORED = OLD_APP.replace("{ id: 'outputs',", "{ id: 'backlinks', title: 'Backlinks', content: <Backlinks /> },\n        { id: 'outputs',");
const OLD_PAGE = "import { Page } from '@dashagent/dashboard';\nexport function Overview() {\n  return <Page title=\"Overview\">Runs</Page>;\n}\n";

function memorySettings(): SettingsStore {
  let current = defaultSettings();
  return { get: () => current, update: async (change) => (current = change(current)) };
}

let base: string;
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'dash-retire-'));
});
afterEach(() => {
  rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function open() {
  const dataDir = join(base, 'data');
  const service = createService({
    onShutdown: () => {},
    emit: () => {},
    dataDir,
    pipelinesDir: join(base, 'pipelines'),
    settings: memorySettings(),
    keychain: { get: async () => null, set: async () => {}, delete: async () => {} },
    launchTerminal: async (command) => ({ started: false, command, error: 'test' }),
    adapters: () => [],
    // The test drives the removal itself, after it has added its pipelines.
    retireOnStart: false,
  });
  let id = 0;
  async function call<T>(method: string, params: unknown): Promise<T> {
    const response = await service.dispatch({ type: 'request', id: ++id, method, params });
    if (!response?.ok) throw new Error(response ? response.error.message : 'no response');
    return response.result as T;
  }
  const retire = () => retireOldDashboards({ dataDir, emit: () => {}, call: service.call });
  return { service, call, retire, dataDir };
}

const write = (dir: string, files: Record<string, string>) => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
};

function hashes(dir: string, root = dir, into: Record<string, string> = {}): Record<string, string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) hashes(path, root, into);
    else into[relative(root, path).replaceAll('\\', '/')] = createHash('sha256').update(readFileSync(path)).digest('hex');
  }
  return into;
}

/** A copy of an example with these files on top, added as a pipeline. */
async function add(call: <T>(method: string, params: unknown) => Promise<T>, name: string, from: string, files: Record<string, string>): Promise<PipelineDetail> {
  const source = join(base, name);
  cpSync(from, source, { recursive: true });
  write(source, files);
  return call<PipelineDetail>('pipelines.add', { path: source });
}

const dashboard = (files: Record<string, string>) => Object.fromEntries(Object.entries(files).map(([path, text]) => [`dashboard/${path}`, text]));
const created = { 'rules.md': '# Rules\n\nKeep it short.\n', 'preferences.md': '---\ntone: Calm\n---\n# Your preferences\n\nCalm notes.\n' };

it('tells an old-template dashboard from the new template and the SEO example', () => {
  const folder = (files: Record<string, string>) => {
    const dir = mkdtempSync(join(base, 'f-'));
    write(dir, files);
    return dir;
  };
  expect(isOldTemplateDashboard(folder({ 'dashboard/App.tsx': OLD_APP }))).toBe(true);
  expect(isOldTemplateDashboard(folder({ 'dashboard/App.tsx': OLD_TAILORED }))).toBe(true);
  expect(isOldTemplateDashboard(folder(dashboard(templateFiles)))).toBe(false);
  expect(isOldTemplateDashboard(SEO)).toBe(false);
  expect(isOldTemplateDashboard(folder({ 'notes.md': 'no dashboard\n' }))).toBe(false);
});

it('removes an old-template dashboard as one retire change, keeps the new ones, runs once, and undo brings it back', async () => {
  const { service, call, retire, dataDir } = open();
  const old = await add(call, 'old', SAMPLE, { ...created, ...dashboard({ 'App.tsx': OLD_TAILORED, 'pages/Overview.tsx': OLD_PAGE }) });
  const fresh = await add(call, 'fresh', SAMPLE, { ...created, ...dashboard(templateFiles) });
  const seo = await add(call, 'seo', SEO, {});
  // An edit by hand that no checkpoint has seen yet: undo must bring it back too.
  writeFileSync(join(old.folder, 'dashboard', 'pages', 'Overview.tsx'), `${OLD_PAGE}// edited by hand\n`);
  const before = { old: hashes(old.folder), fresh: hashes(fresh.folder), seo: hashes(seo.folder) };

  expect(await retire()).toEqual([{ pipelineId: old.id, changeId: expect.any(String) }]);
  expect(existsSync(join(old.folder, 'dashboard'))).toBe(false);
  expect(readFileSync(join(old.folder, 'rules.md'), 'utf8')).toBe(created['rules.md']);
  expect(readFileSync(join(old.folder, 'preferences.md'), 'utf8')).toBe(created['preferences.md']);
  expect(hashes(fresh.folder)).toEqual(before.fresh);
  expect(hashes(seo.folder)).toEqual(before.seo);
  expect(await call('pipelines.changes', { pipelineId: fresh.id })).toEqual([]);
  expect(await call('dashboards.get', { pipelineId: old.id })).toMatchObject({ status: 'none' });

  const changes = await call<PipelineChange[]>('pipelines.changes', { pipelineId: old.id });
  expect(changes).toHaveLength(1);
  expect(changes[0]).toMatchObject({ kind: 'retire', by: 'you', summary: 'Removed the old dashboard (M6b)', canUndo: true });
  expect(changes[0]!.files.map((file) => file.path).sort()).toEqual(['dashboard/App.tsx', 'dashboard/pages/Overview.tsx']);
  expect(changes[0]!.files.every((file) => file.change === 'deleted')).toBe(true);
  expect(JSON.parse(readFileSync(retireMarker(dataDir, old.id), 'utf8'))).toMatchObject({ changeId: changes[0]!.id });

  await call('pipelines.undoChange', { pipelineId: old.id, changeId: changes[0]!.id });
  expect(hashes(old.folder)).toEqual(before.old);

  // A second start leaves the restored dashboard alone.
  expect(await retire()).toEqual([]);
  expect(hashes(old.folder)).toEqual(before.old);
  expect(await call<PipelineChange[]>('pipelines.changes', { pipelineId: old.id })).toMatchObject([{ kind: 'retire', canUndo: false }]);
  await service.closeAll();
}, 60_000);

it('leaves alone a pipeline added after the first pass, whatever its page ids', async () => {
  const { service, call, retire } = open();
  expect(await retire()).toEqual([]);
  // Imported and Created after the upgrade: a Create may name its pages overview, history and data.
  const later = await add(call, 'later', SAMPLE, { ...created, ...dashboard({ 'App.tsx': OLD_APP, 'pages/Overview.tsx': OLD_PAGE }) });
  const before = hashes(later.folder);
  expect(await retire()).toEqual([]);
  expect(hashes(later.folder)).toEqual(before);
  expect(await call('pipelines.changes', { pipelineId: later.id })).toEqual([]);
  await service.closeAll();
}, 60_000);
