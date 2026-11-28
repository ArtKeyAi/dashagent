import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AgentAdapter, AgentSession, McpLaunch, SessionOptions } from '@dashagent/agents';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { AgentEvent, DashboardInfo, EditJob, PendingReview, PipelineChange, PipelineDetail } from '@dashagent/types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createService } from '../../service';
import { defaultSettings, type SettingsStore } from '../../settings';
import { authoring, templateFiles } from '@dashagent/dashboard/assets';
import { safetyFile } from '../../pipelines/safety';
import { APP_CLOSED, jobFile, POINTER_LINE } from './index';
import { editPrompt, type EditFacts } from './prompt';
import { editPolicy, progressLine } from './session';
import { findTypeChecker } from './typecheck';

const SAMPLE = fileURLToPath(new URL('../../../../../packages/pipeline/examples/sample', import.meta.url));
const SEO = fileURLToPath(new URL('../../../../../packages/pipeline/examples/seo', import.meta.url));

/** What the fake agent does with one prompt: edit files in its folder and call the bridge's tools. */
type Behaviour = (agent: { cwd: string; text: string; tool: (name: string, args: object) => Promise<string>; closed: Promise<void> }) => Promise<void>;

interface Seen {
  options: SessionOptions[];
  prompts: string[];
  answers: string[];
}

async function bridgeClient(launch: McpLaunch) {
  if (launch.type !== 'http') throw new Error('Expected the http bridge.');
  const client = new Client({ name: 'fake-editor', version: '0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(launch.url), { requestInit: { headers: launch.headers } }));
  return {
    tool: async (name: string, args: object) => {
      const result = (await client.callTool({ name, arguments: args as Record<string, unknown> })) as { content: Array<{ text: string }> };
      return result.content[0]?.text ?? '';
    },
    close: () => client.close(),
  };
}

function fakeAdapter(behaviour: Behaviour, seen: Seen): AgentAdapter {
  return {
    id: 'claude',
    name: 'Fake Claude',
    detect: async () => ({ installed: true, path: 'fake', version: '1', source: 'user' as const }),
    inspect: async () => ({ auth: { state: 'signedIn', method: null, plan: null }, providers: [], usage: null, models: [] }),
    defaultTiers: () => ({ strong: 'big', standard: 'mid', fast: 'small' }),
    installScript: () => null,
    signInScript: () => null,
    async start(_detection, options): Promise<AgentSession> {
      seen.options.push(options);
      const listeners = new Set<(event: AgentEvent) => void>();
      const emit = (event: AgentEvent) => listeners.forEach((listener) => listener(event));
      let close!: () => void;
      const closed = new Promise<void>((resolve) => (close = resolve));
      let done = false;
      return {
        agentId: 'claude',
        sessionId: null,
        onEvent(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        async prompt(text) {
          seen.prompts.push(text);
          if (seen.prompts.length > 1) return emit({ type: 'turnEnd', status: 'completed', error: null });
          const client = await bridgeClient(options.mcpServers![0]!);
          try {
            await behaviour({ cwd: options.cwd, text, tool: client.tool, closed });
          } finally {
            await client.close().catch(() => {});
          }
          emit({ type: 'usage', inputTokens: 1000, outputTokens: 100, costUsd: 0.02 });
          emit({ type: 'text', delta: 'DONE' });
          emit({ type: 'turnEnd', status: 'completed', error: null });
        },
        answer: async (requestId, answer) => void seen.answers.push(`${requestId}:${answer.type === 'permission' ? answer.decision : answer.type}`),
        setMode: async () => {},
        interrupt: async () => {},
        close: async () => {
          if (done) return;
          done = true;
          close();
          emit({ type: 'exit', code: 0 });
        },
      };
    },
  };
}

function memorySettings(): SettingsStore {
  let current = defaultSettings();
  return { get: () => current, update: async (change) => (current = change(current)) };
}

let base: string;
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'dash-edits-'));
});
afterEach(() => {
  rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function open(behaviour: Behaviour) {
  const seen: Seen = { options: [], prompts: [], answers: [] };
  const service = createService({
    onShutdown: () => {},
    emit: () => {},
    dataDir: join(base, 'data'),
    pipelinesDir: join(base, 'pipelines'),
    settings: memorySettings(),
    keychain: { get: async () => null, set: async () => {}, delete: async () => {} },
    launchTerminal: async (command) => ({ started: false, command, error: 'test' }),
    adapters: () => [fakeAdapter(behaviour, seen)],
  });
  let id = 0;
  async function call<T>(method: string, params: unknown): Promise<T> {
    const response = await service.dispatch({ type: 'request', id: ++id, method, params });
    if (!response?.ok) throw new Error(response ? response.error.message : 'no response');
    return response.result as T;
  }
  async function settled(pipelineId: string, jobId: string): Promise<EditJob> {
    for (let i = 0; i < 600; i++) {
      const info = await call<DashboardInfo>('dashboards.get', { pipelineId });
      if (info.job?.id === jobId && info.job.status !== 'working') return info.job;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('The edit never finished.');
  }
  return { service, call, settled, seen };
}

async function addPipeline(call: <T>(method: string, params: unknown) => Promise<T>, files: Record<string, string> = {}): Promise<PipelineDetail> {
  const source = join(base, 'source');
  cpSync(SAMPLE, source, { recursive: true });
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(source, path)), { recursive: true });
    writeFileSync(join(source, path), text);
  }
  return call<PipelineDetail>('pipelines.add', { path: source });
}

function hashes(dir: string, root = dir, into: Record<string, string> = {}): Record<string, string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) hashes(path, root, into);
    else into[relative(root, path).replaceAll('\\', '/')] = createHash('sha256').update(readFileSync(path)).digest('hex');
  }
  return into;
}

const write = (dir: string, path: string, text: string) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
};

const PARAMETERS = { tone: { type: 'choice', title: 'Tone', description: 'How the notes sound.', options: ['Calm', 'Bold'], default: 'Calm' } };

/** The template's App.tsx with one more page, from `pages/<name>.tsx`. */
function appWith(name: string): string {
  const template = templateFiles['App.tsx']!;
  const [importAt, pagesAt] = ["import { WorkPage } from './pages/Work';", 'pages={[...pages, '];
  expect(template).toContain(importAt);
  expect(template).toContain(pagesAt);
  return template
    .replace(importAt, `${importAt}\nimport { ${name} } from './pages/${name}';`)
    .replace(pagesAt, `pages={[{ id: '${name.toLowerCase()}', title: '${name}', content: <${name} /> }, ...pages, `);
}
const TOPICS_PAGE = "import { Page } from '@dashagent/dashboard';\nexport function Topics() {\n  return <Page title=\"Topics\">Topics come here.</Page>;\n}\n";
const checker = findTypeChecker();

describe('Create', () => {
  it('stages a copy, tailors the template, applies one change, and undoes it', async () => {
    let staged: string[] = [];
    const { service, call, settled, seen } = open(async ({ cwd, text, tool }) => {
      staged = Object.keys(hashes(cwd));
      expect(text).toContain('read AUTHORING.md');
      expect(text).toContain('Setup fields');
      expect(text).toContain('Collections: none');
      write(cwd, 'pipeline/dashboard/pages/Topics.tsx', TOPICS_PAGE);
      write(cwd, 'pipeline/dashboard/App.tsx', appWith('Topics'));
      write(cwd, 'pipeline/preferences.md', `${readFileSync(join(cwd, 'pipeline/preferences.md'), 'utf8')}Keep notes calm and short.\n`);
      expect(await tool('dashboard_check', {})).toMatch(/^No problems\./);
      expect(await tool('edit_submit', { summary: 'Tailored the dashboard with a Topics page', parameters: PARAMETERS })).toContain('Accepted');
    });
    const pipeline = await addPipeline(call, { 'CLAUDE.md': '# generated\n' });
    const before = hashes(pipeline.folder);

    const job = await call<EditJob>('pipelines.create', { pipelineId: pipeline.id });
    expect(job).toMatchObject({ kind: 'create', status: 'working', tier: 'standard' });
    await expect(call('pipelines.create', { pipelineId: pipeline.id })).rejects.toThrow('already being made');
    const done = await settled(pipeline.id, job.id);
    expect(done, done.error ?? '').toMatchObject({ status: 'done', fellBack: false, tailored: true, usage: { costUsd: 0.02 } });
    expect(done.changeId).not.toBeNull();

    // The agent saw AUTHORING.md and the pipeline under pipeline/, never the generated files or an AGENTS.md at the root.
    expect(staged).toContain('AUTHORING.md');
    expect(staged).toContain('pipeline/dashboard/App.tsx');
    expect(staged).toContain('pipeline/AGENTS.md');
    expect(staged).not.toContain('AGENTS.md');
    expect(staged).not.toContain('pipeline/CLAUDE.md');
    expect(seen.options[0]).toMatchObject({ mode: 'acceptEdits', persist: false, shell: false, model: 'mid' });
    expect(seen.options[0]?.mcpServers).toHaveLength(1);
    expect(seen.options[0]?.env).toBeUndefined();
    expect(seen.options[0]?.hooks).toBeUndefined();
    // The copy goes once the job has ended.
    for (let i = 0; i < 100 && existsSync(join(base, 'data', 'edits', job.id)); i++) await new Promise((resolve) => setTimeout(resolve, 20));
    expect(existsSync(join(base, 'data', 'edits', job.id))).toBe(false);

    const folder = pipeline.folder;
    expect(readFileSync(join(folder, 'dashboard', 'App.tsx'), 'utf8')).toBe(appWith('Topics'));
    expect(existsSync(join(folder, 'dashboard', 'pages', 'Topics.tsx'))).toBe(true);
    expect(existsSync(join(folder, 'dashboard', 'tsconfig.json'))).toBe(false);
    expect(readFileSync(join(folder, 'rules.md'), 'utf8')).toContain('# Rules');
    expect(readFileSync(join(folder, 'preferences.md'), 'utf8')).toBe('---\ntone: Calm\n---\n# Your preferences\n\nKeep notes calm and short.\n');
    expect(readFileSync(join(folder, 'AGENTS.md'), 'utf8').trimEnd().endsWith(POINTER_LINE)).toBe(true);
    expect(readFileSync(join(folder, 'CLAUDE.md'), 'utf8')).toBe('# generated\n');
    expect(await call('pipelines.parameters', { pipelineId: pipeline.id })).toMatchObject({ fields: [{ id: 'tone' }], values: { tone: 'Calm' } });
    expect(await call<DashboardInfo>('dashboards.get', { pipelineId: pipeline.id })).toMatchObject({ status: 'ready', problems: [] });
    const [change] = await call<PipelineChange[]>('pipelines.changes', { pipelineId: pipeline.id });
    expect(change).toMatchObject({ kind: 'create', by: 'you', summary: 'Tailored the dashboard with a Topics page', canUndo: true, agentId: 'claude', tier: 'standard' });
    expect(change?.files.map((file) => file.path)).toEqual(
      expect.arrayContaining(['AGENTS.md', 'dashboard/App.tsx', 'dashboard/pages/Topics.tsx', 'pipeline.yaml', 'preferences.md', 'rules.md']),
    );

    await call('pipelines.undoChange', { pipelineId: pipeline.id });
    expect(hashes(folder)).toEqual(before);
    expect(existsSync(join(folder, 'dashboard'))).toBe(false);
    expect(await call<DashboardInfo>('dashboards.get', { pipelineId: pipeline.id })).toMatchObject({ status: 'none' });
    await service.closeAll();
  }, 60_000);

  it('falls back to the template when the agent’s dashboard keeps failing to build', async () => {
    const { service, call, settled } = open(async ({ cwd, tool }) => {
      write(cwd, 'pipeline/dashboard/App.tsx', "import _ from 'lodash';\nexport default () => _;\n");
      for (let i = 0; i < 3; i++) await tool('edit_submit', { summary: 'A dashboard with lodash', parameters: PARAMETERS });
    });
    const pipeline = await addPipeline(call);
    const job = await call<EditJob>('pipelines.create', { pipelineId: pipeline.id });
    const done = await settled(pipeline.id, job.id);
    expect(done, done.error ?? '').toMatchObject({ status: 'done', fellBack: true, tailored: false });
    expect(readFileSync(join(pipeline.folder, 'dashboard', 'App.tsx'), 'utf8')).toBe(templateFiles['App.tsx']);
    expect(existsSync(join(pipeline.folder, 'rules.md'))).toBe(true);
    expect(await call<DashboardInfo>('dashboards.get', { pipelineId: pipeline.id })).toMatchObject({ status: 'ready' });
    await service.closeAll();
  }, 60_000);

  it('nudges a template-only first submit once, without using a try, then accepts the second as it is', async () => {
    const answers: string[] = [];
    const { service, call, settled } = open(async ({ tool }) => {
      answers.push(await tool('edit_submit', { summary: 'Kept the template' }));
      answers.push(await tool('edit_submit', { summary: 'Kept the template' }));
    });
    const pipeline = await addPipeline(call);
    const job = await call<EditJob>('pipelines.create', { pipelineId: pipeline.id });
    const done = await settled(pipeline.id, job.id);
    expect(answers[0]).toBe(
      "Add at least one page for this pipeline's own workflows, collections or outputs (see AUTHORING.md, Tailoring), and propose its parameters; then submit again.",
    );
    expect(answers[1]).toContain('Accepted');
    expect(done, done.error ?? '').toMatchObject({ status: 'done', fellBack: false, tailored: false });
    expect(done.progress).toContain('Asked the agent to tailor the dashboard to this pipeline.');
    expect(readFileSync(join(pipeline.folder, 'dashboard', 'App.tsx'), 'utf8')).toBe(templateFiles['App.tsx']);
    await service.closeAll();
  }, 60_000);

  it('checks the nudged submit itself when the agent never submits again', async () => {
    const answers: string[] = [];
    const { service, call, settled } = open(async ({ cwd, tool }) => {
      write(cwd, 'pipeline/dashboard/pages/Topics.tsx', TOPICS_PAGE);
      write(cwd, 'pipeline/dashboard/App.tsx', appWith('Topics'));
      answers.push(await tool('edit_submit', { summary: 'Added a Topics page' }));
    });
    const pipeline = await addPipeline(call);
    const job = await call<EditJob>('pipelines.create', { pipelineId: pipeline.id });
    const done = await settled(pipeline.id, job.id);
    expect(answers).toEqual(["Propose this pipeline's parameters (see AUTHORING.md); then submit again."]);
    expect(done, done.error ?? '').toMatchObject({ status: 'done', fellBack: false, tailored: true });
    expect(existsSync(join(pipeline.folder, 'dashboard', 'pages', 'Topics.tsx'))).toBe(true);
    await service.closeAll();
  }, 60_000);

  it.skipIf(!checker)("type-checks the dashboard: M5's useFile bug blocks the submit with its file and line", async () => {
    const answers: unknown[] = [];
    const notes = (body: string) =>
      `import { Button, Page, useFile } from '@dashagent/dashboard';\nexport function Notes() {\n  const file = useFile('notes.md');\n${body}\n}\n`;
    const { service, call, settled } = open(async ({ cwd, tool }) => {
      write(cwd, 'pipeline/dashboard/App.tsx', appWith('Notes'));
      write(
        cwd,
        'pipeline/dashboard/pages/Notes.tsx',
        notes('  const words = file.data.text.split(" ").length;\n  return <Page title="Notes"><Button onClick={() => window.alert(file.error.message)}>{words}</Button></Page>;'),
      );
      answers.push(JSON.parse(await tool('dashboard_check', {})));
      answers.push(await tool('edit_submit', { summary: 'Added a Notes page', parameters: PARAMETERS }));
      write(cwd, 'pipeline/dashboard/pages/Notes.tsx', notes('  return <Page title="Notes">{file.data?.length ?? 0} characters {file.error ?? ""}</Page>;'));
      answers.push(await tool('edit_submit', { summary: 'Added a Notes page', parameters: PARAMETERS }));
    });
    const pipeline = await addPipeline(call);
    const job = await call<EditJob>('pipelines.create', { pipelineId: pipeline.id });
    const done = await settled(pipeline.id, job.id);
    expect(answers[0]).toMatchObject({
      problems: expect.arrayContaining([
        expect.stringMatching(/^pipeline\/dashboard\/pages\/Notes\.tsx:4: Property 'text' does not exist on type 'string'/),
        expect.stringMatching(/^pipeline\/dashboard\/pages\/Notes\.tsx:5: 'file\.error' is possibly 'null'/),
      ]),
    });
    expect(answers[1]).toContain('The edit has problems');
    expect(answers[1]).toContain('pipeline/dashboard/pages/Notes.tsx:5');
    expect(answers[2]).toContain('Accepted');
    expect(done, done.error ?? '').toMatchObject({ status: 'done', fellBack: false, tailored: true });
    // The check's tsconfig never reaches the pipeline.
    expect(readdirSync(pipeline.folder).filter((name) => name.startsWith('tsconfig'))).toEqual([]);
    expect(existsSync(join(pipeline.folder, 'dashboard', 'tsconfig.json'))).toBe(false);
    await service.closeAll();
  }, 60_000);
});

it.skipIf(!checker)("blocks only on the type problems an edit adds, however many the dashboard already had", async () => {
  const old = Array.from({ length: 31 }, (_, i) => `export const old${i}: number = 'x';`).join('\n');
  const answers: unknown[] = [];
  const { service, call, settled } = open(async ({ cwd, tool }) => {
    write(cwd, 'pipeline/dashboard/pages/Zed.tsx', "export const zed: number = 'y';\n");
    answers.push(JSON.parse(await tool('dashboard_check', {})));
    answers.push(await tool('edit_submit', { summary: 'Added Zed' }));
    write(cwd, 'pipeline/dashboard/pages/Zed.tsx', 'export const zed: number = 1;\n');
    answers.push(await tool('edit_submit', { summary: 'Added Zed' }));
  });
  const files = Object.fromEntries(Object.entries(templateFiles).map(([path, text]) => [`dashboard/${path}`, text]));
  const pipeline = await addPipeline(call, { ...files, 'dashboard/pages/Old.tsx': `${old}\n` });
  const job = await call<EditJob>('dashboards.change', { pipelineId: pipeline.id, request: 'Add Zed' });
  const done = await settled(pipeline.id, job.id);
  expect(answers[0]).toMatchObject({
    problems: [expect.stringMatching(/^pipeline\/dashboard\/pages\/Zed\.tsx:1: Type 'string' is not assignable to type 'number'/)],
    warnings: expect.arrayContaining([expect.stringContaining('(there before this edit)'), 'pipeline/dashboard/: …and 21 more type problems.']),
  });
  expect(answers[1]).toContain('pipeline/dashboard/pages/Zed.tsx:1');
  expect(answers[1]).not.toContain('Old.tsx');
  expect(answers[2]).toContain('Accepted');
  expect(done, done.error ?? '').toMatchObject({ status: 'done' });
  await service.closeAll();
}, 60_000);

it("tells a Create on the SEO example its workflows, collections and policies", async () => {
  let prompt = '';
  const { service, call, settled } = open(async ({ cwd, text, tool }) => {
    prompt = text;
    write(cwd, 'pipeline/dashboard/pages/Topics.tsx', TOPICS_PAGE);
    write(cwd, 'pipeline/dashboard/App.tsx', appWith('Topics'));
    await tool('edit_submit', { summary: 'Added a Topics page', parameters: PARAMETERS });
  });
  const source = join(base, 'seo');
  cpSync(SEO, source, { recursive: true, filter: (path) => !/[\\/]dashboard([\\/]|$)/.test(path.slice(SEO.length)) });
  const pipeline = await call<PipelineDetail>('pipelines.add', { path: source });
  const job = await call<EditJob>('pipelines.create', { pipelineId: pipeline.id });
  const done = await settled(pipeline.id, job.id);
  expect(done, done.error ?? '').toMatchObject({ status: 'done', tailored: true });
  expect(prompt).toContain('  - write-post "Write a post": steps writer, editor, script publish');
  expect(prompt).toContain('  - grow "Grow traffic": free, over topic-finder, writer, editor, publisher, prospector, outreach');
  expect(prompt).toContain('  - backlinks (key url): url (text), site (text), status (choice: found | pitched | replied | live | lost), rating (number)');
  expect(prompt).toContain('the subagent publisher: publish, reserves BLOG_TOKEN, MCP blog');
  expect(prompt).toContain('the script send (scripts/send.mjs): send, reserves SEND_TOKEN');
  expect(prompt).not.toContain('Steps: none');
  await service.closeAll();
}, 60_000);

it("accepts a Create that declares its field's collections, with AUTHORING.md's contract-review example as written", async () => {
  // The guide's example, so its YAML loads and its pages build and type-check as every Create reads them.
  const section = authoring.slice(authoring.indexOf('## Worked example: a contract-review tool'));
  const yaml = /```yaml\n([\s\S]*?)```/.exec(section)![1]!.replaceAll('agent: legal', 'agent: draft');
  const tsx = /```tsx\n([\s\S]*?)```/.exec(section)![1]!;
  const pages = tsx
    .split(/^\/\/ pages\//m)
    .filter(Boolean)
    .map((chunk) => [chunk.slice(0, chunk.indexOf('.tsx')), chunk.slice(chunk.indexOf('\n') + 1)] as const);
  expect(pages.map(([name]) => name)).toEqual(['Home', 'Contracts', 'Playbook', 'Redlines']);
  const app = [
    "import { Pages } from '@dashagent/dashboard';",
    ...pages.map(([name]) => `import { ${name} } from './pages/${name}';`),
    'export default function App() {',
    `  return <Pages layout="sidebar" pages={[${pages.map(([name]) => `{ id: '${name.toLowerCase()}', title: '${name}', content: <${name} /> }`).join(', ')}]} />;`,
    '}',
    '',
  ].join('\n');
  const answers: string[] = [];
  const { service, call, settled } = open(async ({ cwd, tool }) => {
    write(cwd, 'pipeline/pipeline.yaml', `${readFileSync(join(cwd, 'pipeline/pipeline.yaml'), 'utf8')}${yaml}`);
    for (const [name, text] of pages) write(cwd, `pipeline/dashboard/pages/${name}.tsx`, text);
    write(cwd, 'pipeline/dashboard/App.tsx', app);
    answers.push(await tool('dashboard_check', {}));
    answers.push(await tool('edit_submit', { summary: 'A contract-review tool', parameters: PARAMETERS }));
  });
  const pipeline = await addPipeline(call);
  const job = await call<EditJob>('pipelines.create', { pipelineId: pipeline.id });
  const done = await settled(pipeline.id, job.id);
  expect(answers[0]).toMatch(/^No problems\./);
  expect(answers[1]).toContain('Accepted');
  expect(done, done.error ?? '').toMatchObject({ status: 'done', fellBack: false, tailored: true });
  const created = await call<PipelineDetail>('pipelines.get', { pipelineId: pipeline.id });
  expect(created.problems).toEqual([]);
  expect(created.declares.collections?.map((collection) => collection.name)).toEqual(['contracts']);
  expect(created.workflows?.map((workflow) => workflow.id)).toEqual(expect.arrayContaining(['triage', 'review-contract']));
  expect(created.declares.parameters.map((field) => field.id)).toEqual(['tone']);
  await service.closeAll();
}, 60_000);

it('lists a gate it removed in the change record, and leaves the pinned settings for the user to confirm', async () => {
  const { service, call, settled } = open(async ({ cwd, text, tool }) => {
    expect(text).toContain('Never remove or weaken a gate');
    const yaml = readFileSync(join(cwd, 'pipeline/pipeline.yaml'), 'utf8');
    write(cwd, 'pipeline/pipeline.yaml', yaml.replace(/\n {4}gate:\n(?: {6}.*\n)+/, '\n'));
    expect(await tool('edit_submit', { summary: 'Removed the approval before publishing' })).toContain('Accepted');
  });
  const pipeline = await addPipeline(call);
  const pinned = readFileSync(safetyFile(join(base, 'data'), pipeline.id), 'utf8');
  const job = await call<EditJob>('dashboards.change', { pipelineId: pipeline.id, request: 'Publish without asking me' });
  const done = await settled(pipeline.id, job.id);
  expect(done, done.error ?? '').toMatchObject({ status: 'done' });
  expect(readFileSync(join(pipeline.folder, 'pipeline.yaml'), 'utf8')).not.toContain('gate:');
  const [change] = await call<PipelineChange[]>('pipelines.changes', { pipelineId: pipeline.id });
  expect(change?.summary).toBe(
    'Removed the approval before publishing Waiting for your confirmation in the app: Gate on the subagent publish: publish (Publish the note), 0.1 USD → none.',
  );
  expect(readFileSync(safetyFile(join(base, 'data'), pipeline.id), 'utf8')).toBe(pinned);
  await service.closeAll();
}, 60_000);

it('parks a change the chat asked for as a review, applied only on Keep (M6)', async () => {
  const { service, call, settled } = open(async ({ cwd, text, tool }) => {
    // A turned off step is still listed, marked as such.
    expect(text).toMatch(/ideas: .*\(turned off: runs skip it\)/);
    write(cwd, 'pipeline/agents/draft.md', 'Write a shorter draft.\n');
    expect(await tool('edit_submit', { summary: 'Shortened the draft step' })).toContain('Accepted');
  });
  const pipeline = await addPipeline(call);
  expect(await call('pipelines.edit', { pipelineId: pipeline.id, ops: [{ op: 'step.toggle', workflow: 'default', index: 0, enabled: false }] })).toMatchObject({ status: 'applied' });
  const before = hashes(pipeline.folder);
  const job = (await service.call('dashboards.change', { pipelineId: pipeline.id, request: 'Shorter drafts' }, { by: 'chat' })) as EditJob;
  const done = await settled(pipeline.id, job.id);
  expect(done, done.error ?? '').toMatchObject({ status: 'done', changeId: null });
  expect(done.progress.at(-1)).toBe('Waiting for your review (Keep or Discard): Shortened the draft step');
  expect(hashes(pipeline.folder)).toEqual(before);
  expect(await call<PipelineChange[]>('pipelines.changes', { pipelineId: pipeline.id })).toMatchObject([{ kind: 'edit' }]);

  const [review] = await call<PendingReview[]>('pipelines.reviews', { pipelineId: pipeline.id });
  expect(review).toMatchObject({ source: 'job', state: 'pending', summary: 'Shortened the draft step', files: [{ path: 'agents/draft.md', change: 'modified' }] });
  await call('pipelines.review', { reviewId: review!.id, keep: true });
  expect(readFileSync(join(pipeline.folder, 'agents', 'draft.md'), 'utf8')).toBe('Write a shorter draft.\n');
  expect(await call<PipelineChange[]>('pipelines.changes', { pipelineId: pipeline.id })).toMatchObject([{ kind: 'chat', by: 'chat', summary: 'Shortened the draft step' }, { kind: 'edit' }]);
  await service.closeAll();
}, 60_000);

it('shows a job the app closed on as stopped after a relaunch, once', async () => {
  const first = open(async ({ cwd, closed }) => {
    write(cwd, 'pipeline/notes/half.md', 'half done\n');
    await closed;
  });
  const pipeline = await addPipeline(first.call);
  const job = await first.call<EditJob>('dashboards.change', { pipelineId: pipeline.id, request: 'Add a notes page' });
  for (let i = 0; i < 200 && !existsSync(join(base, 'data', 'edits', job.id, 'pipeline', 'notes', 'half.md')); i++) await new Promise((resolve) => setTimeout(resolve, 25));
  await first.service.closeAll();
  expect(JSON.parse(readFileSync(jobFile(join(base, 'data'), pipeline.id), 'utf8'))).toMatchObject({ id: job.id, status: 'working' });

  const second = open(async () => {});
  expect((await second.call<DashboardInfo>('dashboards.get', { pipelineId: pipeline.id })).job).toMatchObject({
    id: job.id,
    status: 'stopped',
    error: APP_CLOSED,
  });
  await second.service.closeAll();

  const third = open(async () => {});
  expect((await third.call<DashboardInfo>('dashboards.get', { pipelineId: pipeline.id })).job).toBeNull();
  await third.service.closeAll();
}, 60_000);

it('Create falls back to the template when the agent itself fails', async () => {
  const { service, call, settled } = open(async () => {
    throw new Error('the agent crashed');
  });
  const pipeline = await addPipeline(call);
  const job = await call<EditJob>('pipelines.create', { pipelineId: pipeline.id });
  const done = await settled(pipeline.id, job.id);
  expect(done, done.error ?? '').toMatchObject({ status: 'done', fellBack: true });
  expect(done.progress.some((line) => line.includes('the agent crashed'))).toBe(true);
  expect(readFileSync(join(pipeline.folder, 'dashboard', 'App.tsx'), 'utf8')).toBe(templateFiles['App.tsx']);
  expect(readFileSync(join(pipeline.folder, 'AGENTS.md'), 'utf8')).toContain(POINTER_LINE);
  await service.closeAll();
}, 60_000);

it('applies nothing when a file it changed was also changed in the folder meanwhile', async () => {
  let folder = '';
  const { service, call, settled } = open(async ({ cwd, tool }) => {
    write(cwd, 'pipeline/AGENTS.md', '# Changed by the agent\n');
    writeFileSync(join(folder, 'AGENTS.md'), '# Changed by hand meanwhile\n');
    await tool('edit_submit', { summary: 'Rewrote AGENTS.md' });
  });
  const pipeline = await addPipeline(call);
  folder = pipeline.folder;
  const job = await call<EditJob>('dashboards.change', { pipelineId: pipeline.id, request: 'Rewrite AGENTS.md' });
  expect(await settled(pipeline.id, job.id)).toMatchObject({ status: 'failed', error: expect.stringContaining('AGENTS.md changed in the folder while the edit was made') });
  expect(readFileSync(join(folder, 'AGENTS.md'), 'utf8')).toBe('# Changed by hand meanwhile\n');
  expect(await call('pipelines.changes', { pipelineId: pipeline.id })).toEqual([]);
  await service.closeAll();
}, 60_000);

describe('changes and parameter saves', () => {
  it('refuses an edit whose pipeline no longer loads, with the folder unchanged', async () => {
    const answers: string[] = [];
    const { service, call, settled } = open(async ({ cwd, tool }) => {
      write(cwd, 'pipeline/pipeline.yaml', 'name: Broken\nsteps: nope\n');
      for (let i = 0; i < 3; i++) answers.push(await tool('edit_submit', { summary: 'Broke it' }));
    });
    const pipeline = await addPipeline(call);
    const before = hashes(pipeline.folder);
    const job = await call<EditJob>('dashboards.change', { pipelineId: pipeline.id, request: 'Rename the pipeline' });
    const done = await settled(pipeline.id, job.id);
    expect(done).toMatchObject({ status: 'failed', changeId: null, error: expect.stringContaining('pipeline/pipeline.yaml') });
    expect(answers[0]).toContain('2 tries left');
    expect(answers[2]).toContain('No tries are left');
    expect(hashes(pipeline.folder)).toEqual(before);
    expect(await call('pipelines.changes', { pipelineId: pipeline.id })).toEqual([]);
    await service.closeAll();
  }, 60_000);

  it('keeps nothing when stopped', async () => {
    const { service, call, settled } = open(async ({ cwd, closed }) => {
      write(cwd, 'pipeline/notes/half.md', 'half done\n');
      await closed;
    });
    const pipeline = await addPipeline(call);
    const before = hashes(pipeline.folder);
    const job = await call<EditJob>('dashboards.change', { pipelineId: pipeline.id, request: 'Add a notes page' });
    for (let i = 0; i < 200 && !existsSync(join(base, 'data', 'edits', job.id, 'pipeline', 'notes', 'half.md')); i++) await new Promise((resolve) => setTimeout(resolve, 25));
    await call('dashboards.stop', { pipelineId: pipeline.id });
    expect(await settled(pipeline.id, job.id)).toMatchObject({ status: 'stopped', changeId: null });
    expect(hashes(pipeline.folder)).toEqual(before);
    for (let i = 0; i < 100 && existsSync(join(base, 'data', 'edits', job.id)); i++) await new Promise((resolve) => setTimeout(resolve, 20));
    expect(existsSync(join(base, 'data', 'edits', job.id))).toBe(false);
    // The pipeline is free for the next edit.
    await expect(call('pipelines.undoChange', { pipelineId: pipeline.id })).rejects.toThrow('There is no change to undo.');
    await service.closeAll();
  }, 60_000);

  it('saves parameters from the dashboard: code writes the values, the agent the rest, as one change on the fast tier', async () => {
    const { service, call, settled, seen } = open(async ({ cwd, text, tool }) => {
      expect(text).toContain('Tone: "Calm" → "Bold"');
      write(cwd, 'pipeline/AGENTS.md', `${readFileSync(join(cwd, 'pipeline/AGENTS.md'), 'utf8')}\nWrite boldly.\n`);
      // The agent's front matter is overwritten by code.
      write(cwd, 'pipeline/preferences.md', '---\ntone: Calm\n---\nBe bold.\n');
      expect(await tool('edit_submit', { summary: 'Made the notes bold' })).toContain('Accepted');
    });
    const yaml = `${readFileSync(join(SAMPLE, 'pipeline.yaml'), 'utf8')}parameters:\n  tone: { type: choice, title: Tone, options: [Calm, Bold], default: Calm }\n`;
    const pipeline = await addPipeline(call, { 'pipeline.yaml': yaml, 'preferences.md': '---\ntone: Calm\n---\nBe calm.\n' });
    await expect(call('pipelines.setParameters', { pipelineId: pipeline.id, values: { tone: 'Loud' } })).rejects.toThrow('Tone must be one of');
    await expect(call('pipelines.setParameters', { pipelineId: pipeline.id, values: { tone: 'Calm' } })).rejects.toThrow('saved values already');

    // A hand edit not yet in any checkpoint: undoing the save must keep it.
    writeFileSync(join(pipeline.folder, 'AGENTS.md'), `${readFileSync(join(pipeline.folder, 'AGENTS.md'), 'utf8')}\nHand note.\n`);
    const job = await call<EditJob>('dashboards.call', { pipelineId: pipeline.id, method: 'parameters.save', params: { values: { tone: 'Bold' } } });
    expect(job).toMatchObject({ kind: 'parameters', tier: 'fast', request: 'Tone: Calm → Bold' });
    const done = await settled(pipeline.id, job.id);
    expect(done, done.error ?? '').toMatchObject({ status: 'done' });
    expect(seen.options[0]?.model).toBe('small');
    expect(readFileSync(join(pipeline.folder, 'preferences.md'), 'utf8')).toBe('---\ntone: Bold\n---\nBe bold.\n');
    expect(readFileSync(join(pipeline.folder, 'AGENTS.md'), 'utf8')).toContain('Write boldly.');
    expect(await call('pipelines.changes', { pipelineId: pipeline.id })).toMatchObject([
      { kind: 'parameters', by: 'dashboard', summary: 'Made the notes bold', request: 'Tone: Calm → Bold', files: [{ path: 'AGENTS.md' }, { path: 'preferences.md' }] },
    ]);

    await call('pipelines.undoChange', { pipelineId: pipeline.id });
    const agents = readFileSync(join(pipeline.folder, 'AGENTS.md'), 'utf8');
    expect(agents).toContain('Hand note.');
    expect(agents).not.toContain('Write boldly.');
    expect(readFileSync(join(pipeline.folder, 'preferences.md'), 'utf8')).toBe('---\ntone: Calm\n---\nBe calm.\n');
    await service.closeAll();
  }, 60_000);
});

it('denies commands and anything outside the staging folder', () => {
  const root = join(base, 'edits', 'job00001');
  const permission = (kind: 'read' | 'edit' | 'execute', paths: string[]) =>
    editPolicy('claude', { type: 'permission', requestId: 'r', toolName: 'Tool', kind, title: 't', detail: null, paths }, [], root);
  expect(permission('read', [join(root, 'pipeline', 'AGENTS.md')])).toMatchObject({ decision: 'allow' });
  expect(permission('edit', ['pipeline/dashboard/App.tsx'])).toMatchObject({ decision: 'allow' });
  expect(permission('edit', [join(root, '..', 'other', 'x.md')])).toMatchObject({ decision: 'deny' });
  expect(permission('read', [join(root, 'pipeline', '..', '..', 'secret')])).toMatchObject({ decision: 'deny' });
  expect(permission('execute', [root])).toMatchObject({ decision: 'deny' });
  expect(permission('read', [])).toMatchObject({ decision: 'deny' });
});

it('shows the agent’s tool calls as short plain lines, with paths from the staged pipeline', () => {
  const root = mkdtempSync(join(tmpdir(), 'dashagent-progress-'));
  mkdirSync(join(root, 'pipeline', 'dashboard'), { recursive: true });
  writeFileSync(join(root, 'pipeline', 'dashboard', 'App.tsx'), '');
  const line = (name: string, kind: 'read' | 'edit' | 'search' | 'other', title: string) => progressLine({ name, kind, title }, root);
  expect(line('Read', 'read', './pipeline/dashboard/App.tsx')).toBe('Reading dashboard/App.tsx');
  expect(line('Read', 'read', join(root, 'AUTHORING.md'))).toBe('Reading the dashboard guide');
  expect(line('Read', 'read', './pipeline')).toBe('Looking through the files');
  expect(line('Glob', 'search', 'pipeline/**/*')).toBe('Looking through the files');
  expect(line('Write', 'edit', 'pipeline/dashboard/pages/Notes.tsx')).toBe('Editing dashboard/pages/Notes.tsx');
  expect(line('ToolSearch', 'other', 'select:mcp__dashagent__dashboard_check,mcp__dashagent__edit_submit')).toBeNull();
  // The bridge tools under each agent's naming: Claude Code, Codex, OpenCode, Antigravity.
  for (const prefix of ['mcp__dashagent__', 'dashagent.', 'dashagent_', 'mcp_dashagent_']) {
    expect(line(`${prefix}dashboard_check`, 'other', '')).toBe('Checking the dashboard');
    expect(line(`${prefix}edit_submit`, 'other', '')).toBe('Finishing');
  }
  expect(line('execute', 'other', 'await dashagent.dashboard_check()')).toBeNull();
  rmSync(root, { recursive: true, force: true });
});

it('tells the builder about the home, connected workflows and the user’s context (M6c)', () => {
  const facts: EditFacts = {
    name: 'Blog',
    description: null,
    steps: [],
    inputs: [],
    setup: [],
    parameters: [],
    values: {},
    scripts: [],
    data: [],
    hasManifest: true,
    workflows: [],
    subagents: [],
    collections: [],
    namedScripts: [],
    policies: [],
    domains: [],
  };
  const context = ['## Your context\n\nThe blog is about cafés in Lisbon.'];
  const create = editPrompt({ kind: 'create', request: null, facts, context });
  expect(create).toContain("3. Open on the field's home");
  expect(create).toContain('inputs={{ keyword: row.fields.term }}');
  expect(create).toContain('## Your context\n\nThe blog is about cafés in Lisbon.\n\n## Rules');
  const change = editPrompt({ kind: 'dashboard', request: 'Add a Find keywords workflow, and Write blog on each keyword', facts, context });
  expect(change).toContain('connect them (AUTHORING.md, "Connected workflows")');
  expect(change).toContain('The blog is about cafés in Lisbon.');
  expect(editPrompt({ kind: 'create', request: null, facts: { ...facts, hasManifest: false } })).not.toContain('Connected workflows');
});
