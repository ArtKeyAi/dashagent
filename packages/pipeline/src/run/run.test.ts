import { join } from 'node:path';
import type { Usage } from '@dashagent/types';
import { describe, expect, it } from 'vitest';
import { loadPipeline } from '../load';
import { estimateStep, stepVersion, type UsageSample } from './estimate';
import { firstMissing, gateCheck, gateWaits, parseResultLine } from './progress';
import { coordinatorPrompt, otherRunsNote, stepPrompt, type OtherRun } from './prompt';
import type { StepResult } from './records';
import { runOutputs } from './view';

const usage = (costUsd: number | null, durationMs: number, tokens: number | null = null): Usage => ({
  inputTokens: tokens,
  outputTokens: tokens === null ? null : 0,
  costUsd,
  durationMs,
});

const result = (stepId: string, ok: boolean): StepResult => ({
  version: 1,
  stepId,
  agent: stepId,
  ok,
  summary: null,
  error: null,
  outputs: [],
  usage: usage(null, 1),
  agentId: 'claude',
  model: 'haiku',
  stepVersion: 'v',
  startedAt: 0,
  endedAt: 1,
});

describe('resume point', () => {
  const plan = [{ id: 'ideas' }, { id: 'draft' }, { id: 'publish' }];

  it('starts at the first step without an ok result', () => {
    expect(firstMissing(plan, new Map())).toBe(0);
    expect(firstMissing(plan, new Map([['ideas', result('ideas', true)]]))).toBe(1);
    // A failed step runs again; a later ok result doesn't skip it.
    expect(firstMissing(plan, new Map([['ideas', result('ideas', true)], ['draft', result('draft', false)], ['publish', result('publish', true)]]))).toBe(1);
    expect(firstMissing(plan, new Map(plan.map((step) => [step.id, result(step.id, true)])))).toBe(-1);
  });
});

describe('gates', () => {
  const publish = { kind: 'publish' as const, label: null, cost: null };
  const approval = { kind: 'approval' as const, label: null, cost: null };

  it('waits for approvals always and for always-ask kinds unless turned off', () => {
    expect(gateWaits(null, true)).toBe(false);
    expect(gateWaits(approval, false)).toBe(true);
    expect(gateWaits(publish, true)).toBe(true);
    expect(gateWaits(publish, false)).toBe(false);
  });

  it('keeps a decision made before a restart', () => {
    const decided = [{ stepId: 'publish', spec: publish, state: 'approved' as const, comment: null, decidedAt: 1 }];
    expect(gateCheck('publish', publish, true, [])).toBe('pending');
    expect(gateCheck('publish', publish, true, decided)).toBe('approved');
    expect(gateCheck('publish', publish, false, [])).toBe('none');
  });
});

it("lists a run's changed files as outputs, but not its records logs", () => {
  const outputs = runOutputs([], [{ path: 'notes/a.md', change: 'added' }, { path: 'data/rankings/run-3-abcd1234.jsonl', change: 'added' }], () => true);
  expect(outputs.map((file) => file.path)).toEqual(['notes/a.md']);
});

describe('parseResultLine', () => {
  it('reads the last RESULT line, with the usual markdown around it', () => {
    expect(parseResultLine('Done.\nRESULT: ok - wrote notes/ideas.md')).toEqual({ ok: true, summary: 'wrote notes/ideas.md' });
    expect(parseResultLine('RESULT: ok - first\n**RESULT:** failed — no topic given')).toEqual({ ok: false, summary: 'no topic given' });
    expect(parseResultLine('All done!')).toBeNull();
    expect(parseResultLine('I will draft it in `notes/draft.md`.RESULT: ok - drafted')).toEqual({ ok: true, summary: 'drafted' });
  });
});

describe('estimateStep', () => {
  const target = { pipelineId: 'p', stepId: 'draft', stepVersion: 'v2', agentId: 'claude' as const, model: 'haiku' };
  const sample = (stepVersion: string, cost: number, endedAt: number, stepId = 'draft', pipelineId = 'p'): UsageSample => ({
    pipelineId,
    stepId,
    stepVersion,
    agentId: 'claude',
    model: 'haiku',
    usage: usage(cost, cost * 1000),
    endedAt,
  });

  it('uses the median of the last three runs of the same version', () => {
    const estimate = estimateStep([sample('v2', 1, 1), sample('v2', 9, 2), sample('v2', 2, 3), sample('v2', 3, 4)], target);
    expect(estimate).toMatchObject({ basis: 'sameVersion', runs: 3, costUsd: 3, durationMs: 3000 });
  });

  it('falls back to the last run of an older version, then to similar steps, then to nothing', () => {
    expect(estimateStep([sample('v1', 4, 1), sample('v1', 5, 2)], target)).toMatchObject({ basis: 'olderVersion', runs: 1, costUsd: 5 });
    expect(estimateStep([sample('x', 2, 1, 'ideas'), sample('y', 4, 2, 'other', 'q')], target)).toMatchObject({
      basis: 'similarSteps',
      runs: 2,
      costUsd: 3,
    });
    expect(estimateStep([], target)).toMatchObject({ basis: 'none', costUsd: null });
  });

  it('changes the version when the step changes', () => {
    const base = { pipeline: { rules: 'r' }, step: { spec: '{}' }, agent: { hash: 'a' }, agentId: 'claude' as const, model: 'haiku' };
    expect(stepVersion(base)).toBe(stepVersion({ ...base }));
    expect(stepVersion(base)).not.toBe(stepVersion({ ...base, agent: { hash: 'b' } }));
    expect(stepVersion(base)).not.toBe(stepVersion({ ...base, model: 'sonnet' }));
  });
});

describe('the note on other active runs', () => {
  const run = (number: number, more: Partial<OtherRun> = {}): OtherRun => ({ number, what: 'the task "Ship"', working: [], waiting: false, files: [], collections: [], ...more });

  it('names what each runs, who works now, and the files and collections it touched; nothing when none is active', () => {
    expect(otherRunsNote([])).toBeNull();
    const note = otherRunsNote([
      run(4, { what: 'the workflow "Check\nrankings"', waiting: true }),
      run(3, { working: ['writer', 'editor'], files: ['posts/tea.md'], collections: ['posts'] }),
    ])!;
    expect(note.split('\n').slice(0, 2)).toEqual(['## Other runs working now', '']);
    expect(note).toContain('Avoid editing files another run is working on');
    expect(note).toContain('best-effort');
    // Oldest first, one line each, even when a title holds a line break.
    expect(note.split('\n').slice(-2)).toEqual([
      '- Run 3, the task "Ship": writer, editor working now. Files so far: posts/tea.md. Records in: posts.',
      '- Run 4, the workflow "Check rankings": waiting for approval. No file changes reported yet.',
    ]);
  });

  it('stays near 15 lines however many runs and files there are', () => {
    const files = Array.from({ length: 40 }, (_, i) => `posts/post-${i}.md`);
    const note = otherRunsNote(Array.from({ length: 30 }, (_, i) => run(i + 1, { files, working: ['writer'] })))!;
    const lines = note.split('\n');
    expect(lines.length).toBeLessThanOrEqual(15);
    expect(lines.at(-1)).toBe('- And 20 more runs.');
    expect(lines[4]).toContain('posts/post-4.md and 35 more.');
  });
});

describe('prompts', () => {
  const examples = join(import.meta.dirname, '..', '..', 'examples');

  it('gives a step the rules, its instructions, the inputs, earlier results and the RESULT line', async () => {
    const loaded = await loadPipeline(join(examples, 'sample'));
    if (!loaded.ok) throw new Error('example failed to load');
    const { pipeline } = loaded;
    const step = pipeline.steps[1]!;
    const prompt = stepPrompt({
      pipeline,
      runner: 'steps',
      step,
      agent: pipeline.agents.find((agent) => agent.name === step.agent)!,
      position: { index: 2, total: 3 },
      inputs: { topic: 'Green tea' },
      fields: pipeline.inputs,
      earlier: [{ id: 'ideas', ok: true, summary: 'three ideas', outputs: ['notes/ideas.md'] }],
    });
    expect(prompt).toContain('step 2 of 3, "draft"');
    expect(prompt).toContain('Keep every reply short');
    expect(prompt).toContain('- Topic: Green tea');
    expect(prompt).toContain('- ideas: ok - three ideas (files: notes/ideas.md)');
    expect(prompt).toContain('Write these files: notes/draft.md.');
    expect(prompt).toContain('RESULT: ok - ');
  });

  it("uses AGENTS.md as the coordinator's instructions, not as the steps' rules", async () => {
    const loaded = await loadPipeline(join(examples, 'sample-coordinator'));
    if (!loaded.ok) throw new Error('example failed to load');
    const { pipeline } = loaded;
    const coordinator = coordinatorPrompt({ pipeline, inputs: { request: 'Green tea' }, fields: pipeline.inputs, done: [] });
    expect(coordinator).toContain('You coordinate three step agents');
    expect(coordinator).toContain('- ideas: Lists three ideas about the topic.');
    expect(coordinator).toContain('`run_step`');
    expect(coordinator).toContain('call it again with the same arguments');
    const step = stepPrompt({
      pipeline,
      runner: 'coordinator',
      step: { id: 'ideas', outputs: [] },
      agent: pipeline.agents.find((agent) => agent.name === 'ideas')!,
      position: null,
      inputs: { request: 'Green tea' },
      fields: pipeline.inputs,
      earlier: [],
    });
    expect(step).not.toContain('You coordinate');
  });

  it('lists the skills and the setup answers, and leaves both out when there are none', async () => {
    const loaded = await loadPipeline(join(examples, 'sample'));
    if (!loaded.ok) throw new Error('example failed to load');
    const plain = loaded.pipeline;
    const pipeline = {
      ...plain,
      declares: {
        ...plain.declares,
        skills: [{ name: 'tone', description: 'How notes should sound.', path: 'skills/tone/SKILL.md' }],
        setup: [
          { id: 'brand', type: 'text' as const, title: 'Brand name', description: null, required: true, default: null, options: [] },
          { id: 'tone', type: 'choice' as const, title: 'Tone', description: null, required: false, default: 'Friendly', options: ['Formal', 'Friendly'] },
          { id: 'extra', type: 'text' as const, title: 'Extra', description: null, required: false, default: null, options: [] },
        ],
      },
    };
    const step = plain.steps[0]!;
    const options = { runner: 'steps' as const, step, agent: plain.agents.find((agent) => agent.name === step.agent)!, position: null, inputs: {}, fields: [], earlier: [] };

    const prompt = stepPrompt({ ...options, pipeline, setup: { brand: 'Acme' } });
    expect(prompt).toContain("## Skills\n\nRead a skill's SKILL.md when the work needs it.\n\n- tone: How notes should sound. (skills/tone/SKILL.md)");
    expect(prompt).toContain('## Setup\n\n- Brand name: Acme\n- Tone: Friendly\n\n## Inputs');
    expect(coordinatorPrompt({ pipeline, inputs: {}, fields: [], done: [], setup: { brand: 'Acme' } })).toContain('- Brand name: Acme');

    const bare = stepPrompt({ ...options, pipeline: plain });
    expect(bare).not.toContain('## Skills');
    expect(bare).not.toContain('## Setup');
  });
});
