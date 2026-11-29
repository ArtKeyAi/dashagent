import { createHash } from 'node:crypto';
import { appendFileSync, cpSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createCodexAdapter, createOpenCodeAdapter, type AgentAdapter } from '@dashagent/agents';
import { GENERATED_END, GENERATED_START, loadSuite } from '@dashagent/suite';
import type { AgentEvent, DashboardInfo, EditJob, SafetyState, SuiteChange, SuiteDetail } from '@dashagent/types';
import { describe, expect, it } from 'vitest';
import { createService } from '../../../service';
import { defaultSettings, type SettingsStore } from '../../../settings';
import { homelessSkills } from '../tailoring';
import { dashboardMetafile, dashboardSources, unusedFiles } from '../unused';

/**
 * M6d task 8's live check on a real agent (run by hand, never in CI): one Create on a copy of the sales example
 * (skills only) through the orchestrator's dashboard job.
 *   $env:CREATE_AGENT='codex'; $env:CREATE_MODEL='gpt-6-luna@high'; pnpm --filter @dashagent/orchestrator exec vitest run --config src/dashboards/edits/live/vitest.config.ts
 * DASHAGENT_DATA_DIR and DASHAGENT_SUITES_DIR must point at scratch folders. CREATE_RECHECK=<suite folder> runs the
 * checks again on a folder an earlier run created, with no agent. The results go to a JSON file beside the data folder.
 * It checks: Create didn't fall back; the home has 3 to 5 KPIs with formatters and no prompt box; reports open in
 * DocumentView; every skill has a home; AGENTS.md's generated section lists what Create added; no unused dashboard
 * files; the RunPanel is there; no safety change; the skills and agent configs are untouched.
 */

const AGENT = (process.env['CREATE_AGENT'] ?? 'codex') as 'codex' | 'opencode';
const MODEL = process.env['CREATE_MODEL'] ?? 'gpt-6-luna@high';
const RECHECK = process.env['CREATE_RECHECK'] ?? null;
const required = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error('Set DASHAGENT_DATA_DIR and DASHAGENT_SUITES_DIR to scratch folders.');
  return value;
};
const DATA = required('DASHAGENT_DATA_DIR');
const SUITES = required('DASHAGENT_SUITES_DIR');
const RESULTS = join(DATA, '..', `results-create-${AGENT}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
const SALES = join(__dirname, '..', '..', '..', '..', '..', '..', 'packages', 'suite', 'examples', 'sales');

const CONFIGS = [
  join(homedir(), '.codex', 'config.toml'),
  join(homedir(), '.config', 'opencode', 'opencode.json'),
  join(homedir(), '.config', 'opencode', 'opencode.jsonc'),
];
const hashOf = (file: string) => (existsSync(file) ? createHash('sha256').update(readFileSync(file)).digest('hex') : 'missing');
const listFiles = (dir: string, prefix = ''): string[] =>
  existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? listFiles(join(dir, entry.name), `${prefix}${entry.name}/`) : [`${prefix}${entry.name}`])) : [];
const hashTree = (dir: string) => Object.fromEntries(listFiles(dir).map((file) => [file, hashOf(join(dir, file))]));

/** The agent's events, one JSON line each (text joined per turn), so a run that does nothing can be read afterwards. */
const EVENTS = RESULTS.replace(/\.json$/, '.events.jsonl');
function logged(adapter: AgentAdapter): AgentAdapter {
  let text = '';
  const write = (line: unknown) => appendFileSync(EVENTS, `${JSON.stringify(line)}\n`);
  const log = (event: AgentEvent) => {
    if (event.type === 'text') text += event.delta;
    else {
      if (text) write({ type: 'text', text });
      text = '';
      if (event.type === 'tool') write({ type: 'tool', name: event.name, kind: event.kind, status: event.status, title: event.title.slice(0, 300) });
      else if (event.type === 'permission') write({ type: 'permission', tool: event.toolName, kind: event.kind, title: event.title.slice(0, 300) });
      else if (event.type !== 'usage') write(event);
    }
  };
  return new Proxy(adapter, {
    get(target, prop, receiver) {
      if (prop !== 'start') return Reflect.get(target, prop, receiver);
      return async (...args: Parameters<AgentAdapter['start']>) => {
        const session = await target.start(...args);
        write({ type: 'prompted', at: Date.now() });
        return new Proxy(session, {
          get(inner, key) {
            if (key === 'onEvent') return (listener: (event: AgentEvent) => void) => inner.onEvent((event) => (log(event), listener(event)));
            if (key === 'prompt') return (prompt: string) => (write({ type: 'prompt', text: prompt.slice(0, 200) }), inner.prompt(prompt));
            const value = Reflect.get(inner, key);
            return typeof value === 'function' ? value.bind(inner) : value;
          },
        });
      };
    },
  });
}

function memorySettings(): SettingsStore {
  let current = defaultSettings();
  return { get: () => current, update: async (change) => (current = change(current)) };
}

const OLD_TEMPLATE = ['model.ts', 'parts.tsx', 'pages/Collection.tsx', 'pages/Documents.tsx', 'pages/Work.tsx', 'pages/Settings.tsx'];
const PROMPT_BOX = /\b(AgentBox|NewTask|Textarea|useChat)\b|\bask\(/;

/** The checks on a Created suite folder. Each failure is a sentence; `facts` records what was found. */
async function checkCreate(folder: string, before: { workflows: string[]; collections: string[] }): Promise<{ failures: string[]; facts: Record<string, unknown> }> {
  const failures: string[] = [];
  const facts: Record<string, unknown> = {};
  const sources = dashboardSources(folder) ?? [];
  const code = sources.filter((file) => /\.(tsx?|jsx?)$/.test(file.path));
  const all = code.map((file) => file.text).join('\n');
  facts['files'] = sources.map((file) => file.path);

  // The home: the page with the Metrics row.
  const homes = code.filter((file) => file.text.includes('<Metrics'));
  const home = homes[0];
  const kpis = home ? (home.text.match(/<Metric\b(?!s)/g) ?? []).length : 0;
  facts['home'] = home?.path ?? null;
  facts['kpis'] = kpis;
  facts['formatters'] = [...new Set(all.match(/\bformat(Money|Usd|Count|Number|Duration|Ago)\b/g) ?? [])];
  if (!home) failures.push('No page has a Metrics row of KPIs.');
  else if (kpis < 3 || kpis > 5) failures.push(`The home has ${kpis} KPIs, not 3 to 5.`);
  if (home && !/\bformat(Money|Usd|Count|Number)\(/.test(home.text)) failures.push('The home formats no KPI with formatMoney, formatUsd, formatCount or formatNumber.');
  const boxes = code.filter((file) => PROMPT_BOX.test(file.text)).map((file) => file.path);
  facts['promptBoxes'] = boxes;
  if (boxes.length > 0) failures.push(`Prompt boxes in ${boxes.join(', ')}.`);

  // Reports open in DocumentView.
  const reports = code.filter((file) => file.text.includes('DocumentView') && file.text.includes('reports'));
  facts['reportViews'] = reports.map((file) => file.path);
  if (reports.length === 0) failures.push('No page opens the reports in DocumentView.');

  // Every skill has a home.
  const loaded = await loadSuite(folder);
  if (!loaded.ok) {
    failures.push(`The suite doesn't load: ${loaded.problems.map((problem) => problem.message).join(' ')}`);
    return { failures, facts };
  }
  const suite = loaded.suite;
  const homeless = homelessSkills(suite, all);
  facts['skills'] = suite.declares.skills.map((skill) => skill.name);
  facts['homeless'] = homeless;
  if (homeless.length > 0) failures.push(`Skills with no home: ${homeless.join(', ')}.`);

  // AGENTS.md's generated section lists what Create added (and everything else the manifest declares).
  const agents = readFileSync(join(folder, 'AGENTS.md'), 'utf8');
  const section = agents.includes(GENERATED_START) ? agents.slice(agents.indexOf(GENERATED_START), agents.indexOf(GENERATED_END)) : '';
  const workflows = suite.workflows.map((workflow) => workflow.id).filter((id) => id !== 'default');
  const collections = suite.collections.map((collection) => collection.name);
  facts['added'] = { workflows: workflows.filter((id) => !before.workflows.includes(id)), collections: collections.filter((name) => !before.collections.includes(name)) };
  if (!section) failures.push("AGENTS.md has no generated section.");
  const unlisted = [...workflows, ...collections].filter((name) => !section.includes(`\`${name}\``));
  if (section && unlisted.length > 0) failures.push(`The generated section doesn't list ${unlisted.join(', ')}.`);

  // No unused template files.
  const metafile = await dashboardMetafile(folder);
  const unused = metafile ? unusedFiles(metafile, sources) : ['(the dashboard does not build)'];
  const old = OLD_TEMPLATE.filter((path) => existsSync(join(folder, 'dashboard', ...path.split('/'))));
  facts['unused'] = [...unused, ...old];
  if (unused.length + old.length > 0) failures.push(`Unused dashboard files: ${[...unused, ...old].join(', ')}.`);

  // The RunPanel.
  const app = code.find((file) => file.path === 'dashboard/App.tsx')?.text ?? '';
  if (!/<RunPanel\b/.test(app)) failures.push('App.tsx has no <RunPanel />.');
  return { failures, facts };
}

describe(`Create live (${AGENT}, ${MODEL})`, () => {
  it('creates a dashboard for the sales example', async () => {
    const result: Record<string, unknown> = { agent: AGENT, model: MODEL };
    const salesYaml = readFileSync(join(SALES, 'suite.yaml'), 'utf8');
    const before = { workflows: ['research-account', 'prep-call', 'draft-outreach'], collections: ['deals'] };
    expect(salesYaml).toContain('research-account:');
    if (RECHECK) {
      const checked = await checkCreate(RECHECK, before);
      writeFileSync(RESULTS, JSON.stringify({ ...result, recheck: RECHECK, ...checked }, null, 1));
      expect(checked.failures).toEqual([]);
      return;
    }

    const configsBefore = Object.fromEntries(CONFIGS.map((file) => [file, hashOf(file)]));
    const started = Date.now();
    const service = createService({
      onShutdown: () => {},
      emit: () => {},
      dataDir: DATA,
      suitesDir: SUITES,
      settings: memorySettings(),
      keychain: { get: async () => null, set: async () => {}, delete: async () => {} },
      launchTerminal: async (command) => ({ started: false, command, error: 'live check' }),
      // Never Claude Code: only the agent under test, its session's events logged beside the results.
      adapters: (context) => [logged(AGENT === 'codex' ? createCodexAdapter(context('codex')) : createOpenCodeAdapter(context('opencode')))],
    });
    let id = 0;
    const call = async <T,>(method: string, params: unknown): Promise<T> => {
      const response = await service.dispatch({ type: 'request', id: ++id, method, params });
      if (!response?.ok) throw new Error(response ? response.error.message : 'no response');
      return response.result as T;
    };
    let failures: string[] = ['The check did not finish.'];
    try {
      const folder = join(SUITES, `sales-${Date.now().toString(36)}`);
      cpSync(SALES, folder, { recursive: true });
      const skillsBefore = hashTree(join(folder, 'skills'));
      const suite = await call<SuiteDetail>('suites.add', { path: folder });
      const safetyBefore = await call<SafetyState>('suites.safety', { suiteId: suite.id });
      let job = await call<EditJob>('suites.create', { suiteId: suite.id, agentId: AGENT, model: MODEL });
      for (let i = 0; i < 1200 && job.status === 'working'; i++) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        job = (await call<DashboardInfo>('dashboards.get', { suiteId: suite.id })).job ?? job;
      }
      const info = await call<DashboardInfo>('dashboards.get', { suiteId: suite.id });
      const [change] = await call<SuiteChange[]>('suites.changes', { suiteId: suite.id });
      const safety = await call<SafetyState>('suites.safety', { suiteId: suite.id });
      result['folder'] = folder;
      result['job'] = {
        status: job.status,
        fellBack: job.fellBack,
        tailored: job.tailored,
        error: job.error,
        route: job.route ? { agentId: job.route.agentId, model: job.route.model, modelLabel: job.route.modelLabel } : null,
        usage: job.usage,
        minutes: job.endedAt ? +((job.endedAt - job.startedAt) / 60_000).toFixed(2) : null,
        progress: job.progress,
      };
      result['dashboard'] = { status: info.status, problems: info.problems, warnings: info.warnings.length };
      result['change'] = change ? { summary: change.summary, files: change.files.map((file) => `${file.change} ${file.path}`) } : null;
      result['safety'] = { before: safetyBefore.changes, after: safety.changes };
      const checked = await checkCreate(folder, before);
      result['facts'] = checked.facts;
      failures = [
        ...(job.status !== 'done' ? [`The job ended ${job.status}: ${job.error ?? ''}`] : []),
        ...(job.fellBack ? ['Create fell back to the template.'] : []),
        ...(info.status !== 'ready' ? [`The dashboard is ${info.status}.`] : []),
        ...checked.failures,
        ...(safety.changes.length > 0 ? [`Safety changes: ${safety.changes.map((item) => item.what).join('; ')}.`] : []),
        ...(change?.summary.includes('Waiting for your confirmation') ? ['The change record lists a safety change.'] : []),
        ...(JSON.stringify(hashTree(join(folder, 'skills'))) !== JSON.stringify(skillsBefore) ? ['A skill file changed.'] : []),
        ...(statSync(join(folder, 'AGENTS.md')).isFile() ? [] : ['AGENTS.md is missing.']),
      ];
    } finally {
      result['minutes'] = +((Date.now() - started) / 60_000).toFixed(2);
      result['configsUnchanged'] = CONFIGS.every((file) => hashOf(file) === configsBefore[file]);
      result['failures'] = failures;
      writeFileSync(RESULTS, JSON.stringify(result, null, 1));
      await service.closeAll();
    }
    expect(failures).toEqual([]);
    expect(result['configsUnchanged']).toBe(true);
  });
});
