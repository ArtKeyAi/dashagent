import { createHash } from 'node:crypto';
import { cpSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createAntigravityAdapter, createCodexAdapter, createOpenCodeAdapter } from '@dashagent/agents';
import type { RunInfo, SuiteDetail } from '@dashagent/types';
import { describe, expect, it } from 'vitest';
import { createService } from '../../service';
import { defaultSettings, type SettingsStore } from '../../settings';

/**
 * M6d's live checks on real agents (run by hand, never in CI):
 *   $env:SUITE_LIVE='gate'; $env:SUITE_AGENT='codex'; pnpm --filter @dashagent/orchestrator exec vitest run --config src/runs/live/vitest.config.ts
 * `gate`: one default run (the SOP) of the synthetic blog example on the agent, which must finish with a complete
 * bundle. SUITE_AGENT is codex (GPT-6-Luna medium), opencode (a free model) or antigravity. DASHAGENT_DATA_DIR and
 * DASHAGENT_SUITES_DIR must point at scratch folders. The global agent configs are hashed before and after.
 */

const MODE = process.env['SUITE_LIVE'] ?? 'gate';
const AGENT = process.env['SUITE_AGENT'] ?? 'codex';
const MODEL: Record<string, string> = { codex: 'gpt-6-luna@medium', opencode: 'opencode/seaglass-alpha-free', antigravity: 'gemini-4-neon-medium' };
const required = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error('Set DASHAGENT_DATA_DIR and DASHAGENT_SUITES_DIR to scratch folders.');
  return value;
};
const DATA = required('DASHAGENT_DATA_DIR');
const SUITES = required('DASHAGENT_SUITES_DIR');
const RESULTS = join(DATA, '..', `results-${MODE}-${AGENT}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
const EXAMPLES = join(__dirname, '..', '..', '..', '..', '..', 'packages', 'suite', 'examples');

const CONFIGS = [
  join(homedir(), '.claude', 'settings.json'),
  join(homedir(), '.codex', 'config.toml'),
  join(homedir(), '.config', 'opencode', 'opencode.json'),
  join(homedir(), '.config', 'opencode', 'opencode.jsonc'),
  join(homedir(), '.gemini', 'antigravity-cli', 'settings.json'),
];
const hashConfigs = () => Object.fromEntries(CONFIGS.map((file) => [file, existsSync(file) ? createHash('sha256').update(readFileSync(file)).digest('hex') : 'missing']));

function memorySettings(): SettingsStore {
  let current = defaultSettings();
  return { get: () => current, update: async (change) => (current = change(current)) };
}

const listFiles = (dir: string, prefix = ''): string[] =>
  existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? listFiles(join(dir, entry.name), `${prefix}${entry.name}/`) : [`${prefix}${entry.name}`])) : [];

describe(`suite live (${MODE}, ${AGENT})`, () => {
  it('runs', async () => {
    const configsBefore = hashConfigs();
    const started = Date.now();
    const service = createService({
      onShutdown: () => {},
      emit: () => {},
      dataDir: DATA,
      suitesDir: SUITES,
      settings: memorySettings(),
      keychain: { get: async () => null, set: async () => {}, delete: async () => {} },
      launchTerminal: async (command) => ({ started: false, command, error: 'live check' }),
      adapters: (context) => [createCodexAdapter(context('codex')), createOpenCodeAdapter(context('opencode')), createAntigravityAdapter(context('antigravity'))],
    });
    let id = 0;
    async function call<T>(method: string, params: unknown): Promise<T> {
      const response = await service.dispatch({ type: 'request', id: ++id, method, params });
      if (!response?.ok) throw new Error(response ? response.error.message : 'no response');
      return response.result as T;
    }
    const result: Record<string, unknown> = { mode: MODE, agent: AGENT, model: MODEL[AGENT] };
    try {
      if (MODE === 'gate') {
        const folder = join(SUITES, `blog-${Date.now().toString(36)}`);
        cpSync(join(EXAMPLES, 'blog'), folder, { recursive: true });
        const suite = await call<SuiteDetail>('suites.add', { path: folder });
        await call('suites.update', { suiteId: suite.id, mode: 'auto', agentId: AGENT, models: { all: { agentId: AGENT, model: MODEL[AGENT] } } });
        const added = await call<SuiteDetail>('suites.get', { suiteId: suite.id });
        let run = await call<RunInfo>('runs.start', { suiteId: added.id, inputs: { keyword: 'release checklists', article_type: 'how-to' } });
        for (let i = 0; i < 2400 && ['running', 'queued', 'starting'].includes(run.status); i++) {
          await new Promise((resolve) => setTimeout(resolve, 1000));
          run = await call<RunInfo>('runs.get', { runId: run.id });
        }
        const bundle = join(added.folder, 'posts', 'release-checklists');
        result['run'] = {
          id: run.id, status: run.status, error: run.error, turns: run.turns, usage: run.usage,
          minutes: run.endedAt && run.startedAt ? +((run.endedAt - run.startedAt) / 60000).toFixed(2) : null,
          steps: run.steps.map((step) => `${step.id}:${step.status}${step.summary ? ` - ${step.summary.slice(0, 100)}` : ''}`),
        };
        result['bundle'] = listFiles(bundle);
        expect(run.status).toBe('completed');
        for (const part of ['request.json', '01-serp.json', '02-brief.json', '03-draft.md', 'post.md', 'meta.json', 'images/cover.jpg']) {
          expect(existsSync(join(bundle, part)), part).toBe(true);
        }
      }
    } finally {
      result['minutes'] = +((Date.now() - started) / 60000).toFixed(2);
      result['configsUnchanged'] = JSON.stringify(configsBefore) === JSON.stringify(hashConfigs());
      writeFileSync(RESULTS, JSON.stringify(result, null, 1));
      await service.closeAll();
    }
    expect(result['configsUnchanged']).toBe(true);
  });
});
