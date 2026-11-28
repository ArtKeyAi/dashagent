import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { AgentAdapter } from '@dashagent/agents';
import type { EventOf, ModelPreviewItem, ModelsState, OrchestratorEvents, PipelineDetail, RouteInfo, RunInfo } from '@dashagent/types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CallOrigin } from '../context';
import type { Keychain } from '../keychain';
import { fakeAgent, model, twoAgents, type FakeAgent, type FakeTurn } from '../routing/fake-agents';
import { createService } from '../service';
import { defaultSettings, type SettingsStore } from '../settings';

/** M6b: smart model choosing in runs, through the service with fake agents. */

const noKeys: Keychain = { get: async () => null, set: async () => {}, delete: async () => {} };
const SCHEDULE: CallOrigin = { by: 'schedule', scheduleId: 'sched001' };
const HOUR = 3_600_000;

let base: string;
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'dash-routed-'));
});
afterEach(() => {
  rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const STEPS = ['  - agent: ui-builder', '    outputs: [out/ui.md]', '  - agent: writer', '    outputs: [out/post.md]', '  - agent: tagger', '    outputs: [out/tags.md]'];

/** Three steps with three kinds of work: UI code, writing, and tagging (extraction), none with a tier (unless `steps` says). */
function pipelineFolder(steps = STEPS): string {
  const folder = join(base, 'source');
  const files: Record<string, string> = {
    'pipeline.yaml': ['name: Routed pipeline', 'description: Three kinds of work.', 'steps:', ...steps, ''].join('\n'),
    'agents/ui-builder.md': '---\nname: ui-builder\ndescription: Builds the dashboard components.\n---\nBuild it.\n',
    'agents/writer.md': '---\nname: writer\ndescription: Drafts a short post.\n---\nWrite it.\n',
    'agents/tagger.md': '---\nname: tagger\ndescription: Tags each page with its topic.\n---\nTag them.\n',
    // A blog's setup step as the user's pipeline has it: bookkeeping that once ran on the strongest model as "writing".
    'agents/setup.md': '---\nname: setup\ndescription: Makes the slug and post folder and writes request.json.\ntier: fast\n---\nMake the folder and request.json, then add the posts row.\n',
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
  return folder;
}

function memorySettings(): SettingsStore {
  let current = defaultSettings();
  return { get: () => current, update: async (change) => (current = change(current)) };
}

function open(agents: FakeAgent[]) {
  const events: EventOf<OrchestratorEvents>[] = [];
  const adapters: AgentAdapter[] = agents.map(fakeAgent);
  const service = createService({
    onShutdown: () => {},
    emit: (event) => events.push(event),
    dataDir: join(base, 'data'),
    pipelinesDir: join(base, 'pipelines'),
    settings: memorySettings(),
    keychain: noKeys,
    launchTerminal: async (command) => ({ started: false, command, error: 'test' }),
    adapters: () => adapters,
  });
  const call = <T>(method: string, params: unknown, origin?: CallOrigin) => service.call(method as never, params as never, origin) as Promise<T>;
  async function until(runId: string, check: (run: RunInfo) => boolean, tries = 500): Promise<RunInfo> {
    for (let i = 0; i < tries; i++) {
      const run = await call<RunInfo>('runs.get', { runId });
      if (check(run)) return run;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`Run ${runId} never got there.`);
  }
  async function add(steps?: string[]): Promise<PipelineDetail> {
    await call('agents.list', {});
    const pipeline = await call<PipelineDetail>('pipelines.add', { path: pipelineFolder(steps) });
    await call('pipelines.update', { pipelineId: pipeline.id, alwaysAsk: false });
    return pipeline;
  }
  return { service, call, until, add, events };
}

const routeOf = (run: RunInfo) => Object.fromEntries(run.steps.map((step) => [step.id, step.route]));
/** Where it ran and why that agent (the reason's first part; the kind of work's why follows a ";"). */
const where = (route: RouteInfo | null | undefined) => route && { agentId: route.agentId, model: route.model, reason: route.reason.split('; ')[0] };
const weekly = (usedPercent: number, resetsAt = Date.now() + 48 * HOUR) => ({
  windows: [{ id: 'seven_day', label: 'Weekly limit', usedPercent, resetsAt, kind: 'weekly' as const }],
  checkedAt: Date.now(),
});

describe('routing in runs (M6b)', () => {
  it('runs a code, a writing and an extraction step on three different models, each with its reason, as previewed', async () => {
    const seen: FakeTurn[] = [];
    const { claude, codex } = twoAgents(seen);
    const { service, call, until, add } = open([claude, codex]);
    const pipeline = await add();
    const preview = await call<ModelPreviewItem[]>('models.preview', { pipelineId: pipeline.id, workflow: 'default' });
    const started = await call<RunInfo>('runs.start', { pipelineId: pipeline.id, inputs: {} });
    const done = await until(started.id, (run) => run.status === 'completed');

    expect(routeOf(done)).toEqual({
      'ui-builder': { agentId: 'claude', model: 'sonnet', modelLabel: 'SONNET', role: 'code', reason: 'your default agent; UI code, from its name "ui"', movedFrom: null, pinned: false },
      writer: { agentId: 'claude', model: 'opus', modelLabel: 'OPUS', role: 'writing', reason: 'your default agent; writing, from its name "writer"', movedFrom: null, pinned: false },
      tagger: { agentId: 'claude', model: 'haiku', modelLabel: 'HAIKU', role: 'extraction', reason: 'your default agent; extraction, from its name "tagger"', movedFrom: null, pinned: false },
    });
    expect(seen.map(({ stepId, model: used }) => `${stepId}:${used}`)).toEqual(['ui-builder:sonnet', 'writer:opus', 'tagger:haiku']);
    expect(preview.map((item) => item.route)).toEqual(done.steps.map((step) => step.route));
    // The editor shows each step's role.
    const detail = await call<PipelineDetail>('pipelines.get', { pipelineId: pipeline.id });
    expect(detail.workflows?.[0]?.steps.map((step) => step.role)).toEqual(['code', 'writing', 'extraction']);
    await service.closeAll();
  }, 60_000);

  it('runs a setup step (a folder, request.json, a row) on the quick model, and says why', async () => {
    const seen: FakeTurn[] = [];
    const { claude, codex } = twoAgents(seen);
    const { service, call, until, add } = open([claude, codex]);
    const pipeline = await add(['  - agent: setup', ...STEPS.slice(2, 4)]);
    const started = await call<RunInfo>('runs.start', { pipelineId: pipeline.id, inputs: {} });
    const done = await until(started.id, (run) => run.status === 'completed');
    expect(routeOf(done)['setup']).toMatchObject({ model: 'haiku', role: 'extraction', reason: 'your default agent; setup and bookkeeping, from its name "setup"' });
    expect(routeOf(done)['writer']).toMatchObject({ model: 'opus', role: 'writing' });
    await service.closeAll();
  }, 60_000);

  it("reads a step's own role, tier and model hint", async () => {
    const { claude, codex } = twoAgents([]);
    const { service, call, add } = open([claude, codex]);
    const steps = [...STEPS.slice(0, 4), '  - agent: writer', '    id: short-post', '    model: haiku', '  - agent: tagger', '    role: summary', '    tier: standard'];
    const pipeline = await add(steps);
    const detail = await call<PipelineDetail>('pipelines.get', { pipelineId: pipeline.id });
    expect(detail.workflows?.[0]?.steps.map((step) => [step.id, step.role, step.model ?? null])).toEqual([
      ['ui-builder', 'code', null],
      ['writer', 'writing', null],
      ['short-post', 'writing', 'haiku'],
      ['tagger', 'summary', null],
    ]);
    const preview = await call<ModelPreviewItem[]>('models.preview', { pipelineId: pipeline.id, workflow: 'default' });
    // The hint is used when the agent offers it; a summary aims at the fastest model, but `tier: standard` is its floor.
    expect(preview.map((item) => [item.route?.model, item.route?.role])).toEqual([
      ['sonnet', 'code'],
      ['opus', 'writing'],
      ['haiku', 'writing'],
      ['sonnet', 'summary'],
    ]);
    await service.closeAll();
  }, 60_000);

  it('lets a step pick win over the pipeline, the pipeline over the global one, and runs what the preview shows', async () => {
    const seen: FakeTurn[] = [];
    const { claude, codex } = twoAgents(seen);
    const { service, call, until, add } = open([claude, codex]);
    const pipeline = await add();
    await call('models.set', { role: 'writing', pick: { agentId: 'codex', model: 'gpt-mid' } });
    await call('models.set', { role: 'code', pick: { agentId: 'claude', model: 'opus' } });
    await call('pipelines.update', { pipelineId: pipeline.id, models: { code: { agentId: 'codex', model: 'gpt-small' }, all: { agentId: 'claude', model: 'haiku' } } });
    const preview = await call<ModelPreviewItem[]>('pipelines.setModelPin', {
      pipelineId: pipeline.id,
      target: { kind: 'step', workflow: 'default', step: 'tagger' },
      pick: { agentId: 'codex', model: 'gpt-big' },
    });
    const started = await call<RunInfo>('runs.start', { pipelineId: pipeline.id, inputs: {} });
    const done = await until(started.id, (run) => run.status === 'completed');

    expect(Object.values(routeOf(done)).map(where)).toEqual([
      { agentId: 'codex', model: 'gpt-small', reason: 'your pick for this pipeline' },
      // The pipeline's pick for all its work wins over the global pick for writing.
      { agentId: 'claude', model: 'haiku', reason: 'your pick for this pipeline' },
      { agentId: 'codex', model: 'gpt-big', reason: 'your pick for this step' },
    ]);
    expect(done.steps.every((step) => step.route?.pinned)).toBe(true);
    expect(preview.filter((item) => item.target.kind === 'step').map((item) => where(item.route))).toEqual(Object.values(routeOf(done)).map(where));
    expect(preview.find((item) => item.target.kind === 'step' && item.target.step === 'tagger')?.pick).toEqual({ agentId: 'codex', model: 'gpt-big' });

    // Without the pipeline's picks, the global one covers writing.
    await call('pipelines.update', { pipelineId: pipeline.id, models: {} });
    const writer = (await call<ModelPreviewItem[]>('models.preview', { pipelineId: pipeline.id, workflow: 'default' }))[1];
    expect(where(writer?.route)).toEqual({ agentId: 'codex', model: 'gpt-mid', reason: 'your pick for writing' });
    await service.closeAll();
  }, 60_000);

  it('shows the 80% suggestion once per window, quiet after Not now, and a Move sends movable steps of a scheduled run while a pinned step stays', async () => {
    const seen: FakeTurn[] = [];
    const { claude, codex } = twoAgents(seen);
    const resetsAt = Date.now() + 48 * HOUR;
    claude.usage = weekly(85, resetsAt);
    const { service, call, until, add, events } = open([claude, codex]);
    const pipeline = await add();

    const nudges = (await call<ModelsState>('models.get', {})).nudges;
    expect(nudges).toEqual([expect.objectContaining({ id: `claude:weekly:${resetsAt}`, agentId: 'claude', usedPercent: 85, to: 'codex', windowLabel: 'weekly window' })]);
    // A newer reading of the same window is the same suggestion.
    claude.usage = weekly(88, resetsAt);
    await call('agents.usage', { agentId: 'claude' });
    expect((await call<ModelsState>('models.get', {})).nudges).toEqual([expect.objectContaining({ id: nudges[0]!.id, usedPercent: 88, since: nudges[0]!.since })]);
    expect(events.some((event) => event.name === 'models.changed')).toBe(true);

    // Not now: quiet for this window, back for the next one.
    expect((await call<ModelsState>('models.move', { agentId: 'claude', accept: false })).nudges).toEqual([]);
    claude.usage = weekly(90, resetsAt);
    await call('agents.usage', { agentId: 'claude' });
    expect((await call<ModelsState>('models.get', {})).nudges).toEqual([]);
    const next = resetsAt + 7 * 24 * HOUR;
    claude.usage = weekly(81, next);
    await call('agents.usage', { agentId: 'claude' });
    expect((await call<ModelsState>('models.get', {})).nudges.map((nudge) => nudge.id)).toEqual([`claude:weekly:${next}`]);

    // Move: movable steps start on Codex until the window resets; the step pinned to Claude Code stays there.
    const moved = await call<ModelsState>('models.move', { agentId: 'claude', accept: true });
    expect(moved.moves).toEqual([expect.objectContaining({ from: 'claude', to: 'codex', until: next })]);
    expect(moved.nudges).toEqual([]);
    await call('pipelines.setModelPin', { pipelineId: pipeline.id, target: { kind: 'agent', agent: 'tagger' }, pick: { agentId: 'claude', model: 'haiku' } });
    const started = await call<RunInfo>('runs.start', { pipelineId: pipeline.id, inputs: {} }, SCHEDULE);
    const done = await until(started.id, (run) => run.status === 'completed');
    expect(Object.values(routeOf(done)).map(where)).toEqual([
      { agentId: 'codex', model: 'gpt-mid', reason: 'moved from Claude Code (weekly 81%)' },
      { agentId: 'codex', model: 'gpt-big', reason: 'moved from Claude Code (weekly 81%)' },
      { agentId: 'claude', model: 'haiku', reason: 'your pick for this step' },
    ]);
    expect(done.agentId).toBe('codex');

    // Stop (Settings → Models): a moved agent has no nudge, yet its Move ends, and the window stays quiet until it resets.
    const stopped = await call<ModelsState>('models.move', { agentId: 'claude', accept: false });
    expect(stopped.moves).toEqual([]);
    expect(stopped.nudges).toEqual([]);
    await service.closeAll();
  }, 60_000);

  it('falls movable work back at 100% (an injected test reading) and holds a scheduled run at a step pinned to the used-up agent', async () => {
    const seen: FakeTurn[] = [];
    const { claude, codex } = twoAgents(seen);
    const resetsAt = Date.now() + 5 * HOUR;
    const saved = { instance: process.env['DASHAGENT_TEST_INSTANCE'], usage: process.env['DASHAGENT_TEST_USAGE'] };
    process.env['DASHAGENT_TEST_INSTANCE'] = '1';
    process.env['DASHAGENT_TEST_USAGE'] = JSON.stringify({ claude: weekly(100, resetsAt).windows });
    try {
      const { service, call, until, add } = open([claude, codex]);
      const pipeline = await add();
      const state = await call<ModelsState>('models.get', {});
      expect(state.limited).toEqual([{ agentId: 'claude', until: resetsAt, reason: "Claude Code's weekly window is used up" }]);
      expect(state.nudges).toEqual([]);

      await call('pipelines.setModelPin', { pipelineId: pipeline.id, target: { kind: 'step', workflow: 'default', step: 'tagger' }, pick: { agentId: 'claude', model: 'haiku' } });
      const started = await call<RunInfo>('runs.start', { pipelineId: pipeline.id, inputs: {} }, SCHEDULE);
      const held = await until(started.id, (run) => !!run.held);
      expect(held.status).toBe('running');
      expect(held.held).toMatchObject({ agentId: 'claude', until: resetsAt, reason: "Claude Code's weekly limit is used up." });
      expect(held.steps.map((step) => [step.id, step.status, step.route?.agentId ?? null])).toEqual([
        ['ui-builder', 'done', 'codex'],
        ['writer', 'done', 'codex'],
        ['tagger', 'pending', null],
      ]);
      expect(where(held.steps[0]?.route)?.reason).toBe('moved from Claude Code (its weekly window is used up)');
      expect(seen.map((turn) => turn.agentId)).toEqual(['codex', 'codex']);
      await service.closeAll();
    } finally {
      for (const [key, value] of [['DASHAGENT_TEST_INSTANCE', saved.instance], ['DASHAGENT_TEST_USAGE', saved.usage]] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  }, 60_000);

  it('continues a scheduled run held at a step on another agent than its first, once that agent resets', async () => {
    const seen: FakeTurn[] = [];
    const { claude, codex } = twoAgents(seen);
    const resetsAt = Date.now() + 8_000;
    claude.usage = weekly(100, resetsAt);
    const { service, call, until, add } = open([claude, codex]);
    const pipeline = await add();
    await call('pipelines.setModelPin', { pipelineId: pipeline.id, target: { kind: 'step', workflow: 'default', step: 'tagger' }, pick: { agentId: 'claude', model: 'haiku' } });
    const started = await call<RunInfo>('runs.start', { pipelineId: pipeline.id, inputs: {} }, SCHEDULE);
    const held = await until(started.id, (run) => !!run.held);
    expect(held).toMatchObject({ agentId: 'codex', status: 'running', held: { agentId: 'claude', until: resetsAt } });

    // The scheduler continues it at the reset: the pinned step runs on Claude Code, where it was held.
    const done = await until(started.id, (run) => run.status === 'completed', 1_000);
    expect(Date.now()).toBeGreaterThanOrEqual(resetsAt);
    expect(done.held).toBeNull();
    expect(seen.map(({ agentId, stepId }) => `${stepId}:${agentId}`)).toEqual(['ui-builder:codex', 'writer:codex', 'tagger:claude']);
    await service.closeAll();
  }, 60_000);

  it('marks an agent limited when a step fails on its usage limit, and runs that step once more on the fallback', async () => {
    const seen: FakeTurn[] = [];
    const { claude, codex } = twoAgents(seen);
    claude.limitOn = new Set(['writer']);
    const { service, call, until, add } = open([claude, codex]);
    const pipeline = await add();
    const started = await call<RunInfo>('runs.start', { pipelineId: pipeline.id, inputs: {} });
    const done = await until(started.id, (run) => run.status === 'completed');

    expect(seen.map(({ agentId, stepId }) => `${stepId}:${agentId}`)).toEqual(['ui-builder:claude', 'writer:claude', 'writer:codex', 'tagger:codex']);
    expect(Object.values(routeOf(done)).map(where)).toEqual([
      { agentId: 'claude', model: 'sonnet', reason: 'your default agent' },
      { agentId: 'codex', model: 'gpt-big', reason: 'moved from Claude Code (it hit its usage limit)' },
      { agentId: 'codex', model: 'gpt-small', reason: 'moved from Claude Code (it hit its usage limit)' },
    ]);
    expect((await call<ModelsState>('models.get', {})).limited).toEqual([expect.objectContaining({ agentId: 'claude', reason: 'Claude Code hit its usage limit' })]);
    await service.closeAll();
  }, 60_000);

  it('never moves work onto a pay-per-token model while paid fallback is off', async () => {
    const seen: FakeTurn[] = [];
    const { claude } = twoAgents(seen);
    claude.usage = weekly(100);
    const paid: FakeAgent = {
      id: 'opencode',
      name: 'OpenCode',
      models: [model('openrouter/pricey', 2, { billing: 'key', family: 'gpt-sol' }), model('openrouter/cheap', 1, { billing: 'key', family: 'gpt-luna' })],
      seen,
    };
    const { service, call, add } = open([claude, paid]);
    const pipeline = await add();
    const agentsOf = async () => (await call<ModelPreviewItem[]>('models.preview', { pipelineId: pipeline.id, workflow: 'default' })).map((item) => item.route?.agentId);

    // Off: work stays on the used-up agent (a run you start fails there; a scheduled one waits) rather than spend.
    expect(await agentsOf()).toEqual(['claude', 'claude', 'claude']);
    // On, under its cap: the key may take it.
    await call('models.setPaidFallback', { on: true, capUsd: 5 });
    expect(await agentsOf()).toEqual(['opencode', 'opencode', 'opencode']);
    expect((await call<ModelsState>('models.get', {})).paidFallback).toMatchObject({ on: true, capUsd: 5, spentUsd: 0 });
    await service.closeAll();
  }, 60_000);
});
