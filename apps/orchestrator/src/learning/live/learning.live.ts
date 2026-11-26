import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createClaudeAdapter } from '@dashagent/agents';
import { parseRules, printRules, rulesWords } from '@dashagent/pipeline';
import type { AgentInfo, LearningJob, PipelineChange, PipelineDetail, RulesInfo, RunInfo } from '@dashagent/types';
import { describe, expect, it } from 'vitest';
import { createService } from '../../service';
import { defaultSettings, type SettingsStore } from '../../settings';

/**
 * The learning loop on the real Claude Code (M6 task 4). `rule`: a script run (no agent) gets a feedback comment, and a
 * rule job on the fast tier turns it into a rule (one prompt). `tidy`: a hand-written `rules.md` over 2,000 words,
 * full of repeats and one contradiction, is consolidated on the strong tier (one prompt). `preflight` only detects the
 * agent. Each check gets its own pipeline, so no size trigger spends a prompt the check didn't ask for.
 */

const MODE = process.env['LEARNING_LIVE'] ?? 'preflight';
const required = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error('Set DASHAGENT_DATA_DIR and DASHAGENT_PIPELINES_DIR to scratch folders.');
  return value;
};
const DATA = required('DASHAGENT_DATA_DIR');
const PIPELINES = required('DASHAGENT_PIPELINES_DIR');
const RESULTS = join(DATA, '..', `results-${MODE}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);

/** The global agent configs: hashed before and after, never changed. */
const CONFIGS = [
  join(homedir(), '.claude', 'settings.json'),
  join(homedir(), '.codex', 'config.toml'),
  join(homedir(), '.config', 'opencode', 'opencode.json'),
  join(homedir(), '.config', 'opencode', 'opencode.jsonc'),
];
const hashConfigs = () => Object.fromEntries(CONFIGS.map((file) => [file, existsSync(file) ? createHash('sha256').update(readFileSync(file)).digest('hex') : 'missing']));
/** Claude Code's history folders: a `persist: false` session must add none. */
const claudeProjects = () => {
  const dir = join(homedir(), '.claude', 'projects');
  return existsSync(dir) ? readdirSync(dir).filter((name) => /learning/i.test(name)) : [];
};

function memorySettings(): SettingsStore {
  let current = defaultSettings();
  return { get: () => current, update: async (change) => (current = change(current)) };
}

const TOPICS = [
  'write dates as YYYY-MM-DD',
  'use British spelling',
  'leave out emoji',
  'keep each post under 800 words',
  'write headings in sentence case',
  'link every source you cite',
  'avoid exclamation marks',
  'prefer the active voice',
  'keep paragraphs to three sentences or fewer',
  'give measurements in metric units',
  'explain any jargon in plain words',
  'end each post with a one-line summary',
];
const TEMPLATES = [
  'Always {x}.',
  'Please {x} in every post.',
  'From now on, {x}, as the user asked.',
  'Remember to {x} whenever you write anything for this pipeline.',
  'The user said it again: {x}.',
  'Make sure you {x}; this came up in feedback on several runs.',
  'It is important to {x} in drafts and in published posts alike.',
  'Do not forget to {x}, even for short notes.',
  'When in doubt, {x}.',
  'Every step should {x} before handing its work on.',
  'A reviewer rejected a run because it did not {x}.',
  'Keep in mind that the user wants you to {x}.',
  'Check the output once more and {x} where it was missed.',
  'No exceptions: {x}.',
  'Several people on the team asked for this, so please {x} from today onwards.',
  'Whatever the topic of the run, {x}.',
];
/** Hand-written: every topic in every phrasing, with an older rule the British-spelling ones contradict. */
const FIXTURE = ['Use American spelling.', ...TEMPLATES.flatMap((template) => TOPICS.map((topic) => template.replace('{x}', topic)))];

const YAML = ['name: Learning live', 'steps:', '  - agent: writer', ''].join('\n');
const WRITER = '---\nname: writer\ndescription: Writes a note.\ntier: fast\n---\nWrite one short note.\n';
const SCRIPT = "console.log('RESULT: ok - nothing to do');\n";

describe(`learning live (${MODE})`, () => {
  it('runs', async () => {
    const configsBefore = hashConfigs();
    const projectsBefore = claudeProjects();
    const started = Date.now();
    const service = createService({
      onShutdown: () => {},
      emit: () => {},
      dataDir: DATA,
      pipelinesDir: PIPELINES,
      settings: memorySettings(),
      // Never the real keychain.
      keychain: { get: async () => null, set: async () => {}, delete: async () => {} },
      launchTerminal: async (command) => ({ started: false, command, error: 'live check' }),
      adapters: (context) => [createClaudeAdapter(context('claude'))],
    });
    let id = 0;
    async function call<T>(method: string, params: unknown): Promise<T> {
      const response = await service.dispatch({ type: 'request', id: ++id, method, params });
      if (!response?.ok) throw new Error(response ? response.error.message : 'no response');
      return response.result as T;
    }
    async function settle(pipelineId: string, jobId: string): Promise<LearningJob> {
      for (let i = 0; i < 1200; i++) {
        const job = (await call<RulesInfo>('rules.list', { pipelineId })).jobs.find((item) => item.id === jobId);
        if (job && (job.status === 'done' || job.status === 'failed')) return job;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      throw new Error('The job never ended.');
    }
    function addFolder(name: string, files: Record<string, string>): string {
      const folder = join(PIPELINES, name);
      for (const [path, text] of Object.entries(files)) {
        mkdirSync(join(folder, path, '..'), { recursive: true });
        writeFileSync(join(folder, path), text);
      }
      return folder;
    }
    const result: Record<string, unknown> = { mode: MODE };
    try {
      const agents = await call<AgentInfo[]>('agents.list', {});
      result['agent'] = agents.map((agent) => ({ id: agent.id, version: agent.version, auth: agent.auth.state, tiers: agent.tiers, usage: agent.usage }));
      expect(agents[0]?.auth.state).toBe('signedIn');

      if (MODE === 'rule') {
        const folder = addFolder(`rule-${Date.now()}`, {
          'pipeline.yaml': YAML,
          'agents/writer.md': WRITER,
          'scripts/noop.mjs': SCRIPT,
          'rules.md': printRules({ rules: ['Leave out emoji.'], notes: [] }),
        });
        const pipeline = await call<PipelineDetail>('pipelines.add', { path: folder });
        const run = await call<RunInfo>('runs.script', { pipelineId: pipeline.id, path: 'scripts/noop.mjs' });
        for (let i = 0; i < 120 && (await call<RunInfo>('runs.get', { runId: run.id })).status === 'running'; i++) await new Promise((resolve) => setTimeout(resolve, 250));
        const comment = 'The dates in the notes were written like 3/4/26 again, which is confusing. Use 2026-04-03 style dates.';
        const jobStart = Date.now();
        await call('runs.feedback', { runId: run.id, verdict: 'reject', comment });
        let job: LearningJob | undefined;
        for (let i = 0; i < 40 && !job; i++) {
          job = (await call<RulesInfo>('rules.list', { pipelineId: pipeline.id })).jobs[0];
          if (!job) await new Promise((resolve) => setTimeout(resolve, 250));
        }
        expect(job).toBeDefined();
        const ended = await settle(pipeline.id, job!.id);
        const [change] = await call<PipelineChange[]>('pipelines.changes', { pipelineId: pipeline.id });
        Object.assign(result, {
          job: ended,
          seconds: Math.round((Date.now() - jobStart) / 100) / 10,
          usage: change?.usage ?? null,
          rulesMd: readFileSync(join(folder, 'rules.md'), 'utf8'),
        });
        expect(ended.status, ended.error ?? '').toBe('done');
      }

      if (MODE === 'tidy') {
        const folder = addFolder(`tidy-${Date.now()}`, { 'pipeline.yaml': YAML, 'agents/writer.md': WRITER, 'rules.md': printRules({ rules: FIXTURE, notes: [] }) });
        const pipeline = await call<PipelineDetail>('pipelines.add', { path: folder });
        const before = (await call<RulesInfo>('rules.list', { pipelineId: pipeline.id })).words;
        expect(before).toBeGreaterThan(2000);
        const jobStart = Date.now();
        const job = await call<LearningJob>('rules.tidy', { pipelineId: pipeline.id });
        const ended = await settle(pipeline.id, job.id);
        const after = parseRules(readFileSync(join(folder, 'rules.md'), 'utf8'));
        const [change] = await call<PipelineChange[]>('pipelines.changes', { pipelineId: pipeline.id });
        Object.assign(result, {
          job: ended,
          seconds: Math.round((Date.now() - jobStart) / 100) / 10,
          usage: change?.usage ?? null,
          wordsBefore: before,
          rulesBefore: FIXTURE.length,
          wordsAfter: rulesWords(after.rules),
          rulesAfter: after.rules,
        });
        expect(ended.status, ended.error ?? '').toBe('done');
      }
    } finally {
      await service.closeAll();
      const configsAfter = hashConfigs();
      Object.assign(result, {
        totalSeconds: Math.round((Date.now() - started) / 100) / 10,
        configsUnchanged: JSON.stringify(configsBefore) === JSON.stringify(configsAfter),
        configs: configsAfter,
        newClaudeProjects: claudeProjects().filter((name) => !projectsBefore.includes(name)),
      });
      writeFileSync(RESULTS, `${JSON.stringify(result, null, 2)}\n`);
      console.log(JSON.stringify(result, null, 2));
    }
    expect(result['configsUnchanged']).toBe(true);
  });
});
