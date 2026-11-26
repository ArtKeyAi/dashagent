import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultRunner, loadPipeline } from './load';
import { RunRecord } from './run/records';
import { gateFor } from './safety';

/** M6: steps turned off with `enabled: false`, `outcomes:` fields, and the run record's new fields. */

const examples = join(import.meta.dirname, '..', 'examples');
const temps: string[] = [];

async function folderWith(yaml: string[]): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dashagent-m6-format-'));
  temps.push(dir);
  await mkdir(join(dir, 'agents'));
  for (const name of ['writer', 'editor', 'outreach']) await writeFile(join(dir, 'agents', `${name}.md`), `---\ndescription: The ${name}.\n---\nDo the work.\n`);
  await writeFile(join(dir, 'pipeline.yaml'), yaml.join('\n'));
  return dir;
}

async function loaded(yaml: string[]) {
  const result = await loadPipeline(await folderWith(yaml));
  if (!result.ok) throw new Error(JSON.stringify(result.problems));
  return result.pipeline;
}

async function problems(yaml: string[]) {
  const result = await loadPipeline(await folderWith(yaml));
  if (result.ok) throw new Error('expected problems');
  return result.problems;
}

afterEach(async () => {
  await Promise.all(temps.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const ids = (steps: Array<{ id: string; enabled?: boolean }>) => steps.map((step) => (step.enabled === undefined ? step.id : [step.id, step.enabled]));

describe('turned off steps', () => {
  it('are skipped from steps but kept, in order, in allSteps, where their gate still counts', async () => {
    const pipeline = await loaded([
      'name: Off',
      'steps:',
      '  - agent: writer',
      '  - agent: editor',
      '    enabled: false',
      '    gate: { kind: approval, label: Check the edit }',
      '  - agent: outreach',
      'workflows:',
      '  pitch:',
      '    steps: [ { agent: outreach, enabled: false }, { agent: writer } ]',
    ]);
    expect(ids(pipeline.steps)).toEqual([['writer', true], ['outreach', true]]);
    expect(ids(pipeline.allSteps)).toEqual([['writer', true], ['editor', false], ['outreach', true]]);
    expect(pipeline.workflows[0]).toMatchObject({ id: 'default', steps: pipeline.steps, allSteps: pipeline.allSteps });
    expect(ids(pipeline.workflows[1]!.steps)).toEqual([['writer', true]]);
    expect(ids(pipeline.workflows[1]!.allSteps)).toEqual([['outreach', false], ['writer', true]]);
    expect(gateFor(pipeline, { kind: 'agent', name: 'editor' })).toEqual({ kind: 'approval', label: 'Check the edit', cost: null });
    // A step's version doesn't change when it's turned off and on.
    expect(JSON.parse(pipeline.allSteps[1]!.spec)).not.toHaveProperty('enabled');

    // Every step off: it still loads as a steps pipeline, so its runner doesn't change.
    const allOff = await loaded(['name: All off', 'steps: [ { agent: writer, enabled: false } ]']);
    expect([allOff.steps.length, defaultRunner(allOff), allOff.workflows.map((workflow) => workflow.kind)]).toEqual([0, 'steps', ['steps']]);
  });

  it('report a broken enabled or outcome field with file and line, and count in duplicate step ids', async () => {
    expect(
      await problems([
        'name: Broken',
        'steps:',
        '  - agent: writer',
        '    enabled: maybe',
        'outcomes:',
        '  replied: { type: toggle, default: yes-ish }',
      ]),
    ).toEqual([
      expect.objectContaining({ file: 'pipeline.yaml', line: 4, message: expect.stringContaining('steps.0.enabled') }),
      expect.objectContaining({ file: 'pipeline.yaml', line: 6, message: 'outcomes.replied.default: The default must be a boolean.' }),
    ]);
    expect(await problems(['name: Twice', 'steps: [ { agent: writer }, { agent: writer, enabled: false } ]'])).toEqual([
      expect.objectContaining({ line: 2, message: 'Two steps are called "writer". Give one an id.' }),
    ]);
  });
});

describe('outcomes', () => {
  it('load into declares, and a collection called outcomes is refused with its line', async () => {
    const pipeline = await loaded([
      'name: Outcomes',
      'steps: [ { agent: writer } ]',
      'outcomes:',
      '  replied: { type: toggle, title: Got a reply }',
      '  signed: { type: choice, options: [yes, no, pending], title: Contract signed }',
    ]);
    expect(pipeline.declares.outcomes).toEqual([
      { id: 'replied', type: 'toggle', title: 'Got a reply', description: null, required: false, default: null, options: [] },
      { id: 'signed', type: 'choice', title: 'Contract signed', description: null, required: false, default: null, options: ['yes', 'no', 'pending'] },
    ]);
    expect(await problems(['name: Reserved', 'steps: [ { agent: writer } ]', 'collections:', '  outcomes: { fields: { note: { type: text } } }'])).toEqual([
      { file: 'pipeline.yaml', line: 4, message: '"outcomes" is reserved for run outcomes. Give this collection another name.' },
    ]);
  });
});

describe('older files', () => {
  it('load the M3 and SEO examples with every step on, and no outcomes where none are declared', async () => {
    for (const name of ['sample', 'sample-coordinator', 'seo']) {
      const result = await loadPipeline(join(examples, name));
      if (!result.ok) throw new Error(`${name}: ${JSON.stringify(result.problems)}`);
      const { pipeline } = result;
      expect(pipeline.allSteps).toEqual(pipeline.steps);
      for (const workflow of pipeline.workflows) expect(workflow.allSteps).toEqual(workflow.steps);
      if (name !== 'seo') expect(pipeline.declares).not.toHaveProperty('outcomes');
    }
  });

  it('read a run record without the M6 fields, and one with them', () => {
    const before = {
      version: 1,
      id: 'abcd1234',
      pipelineId: 'efgh5678',
      number: 3,
      status: 'completed',
      runner: 'steps',
      agentId: 'claude',
      mode: 'acceptEdits',
      alwaysAsk: true,
      inputs: {},
      startedAt: 1,
      endedAt: 2,
      plan: [{ id: 'ideas', agent: 'ideas' }],
      gates: [],
      feedback: [{ verdict: 'comment', comment: 'Shorter, please.', at: 2 }],
      checkpoints: { before: null, run: null, undo: null },
      error: null,
      workflow: 'default',
      preApproved: { by: 'host' },
    };
    expect(RunRecord.parse(before)).not.toHaveProperty('held');
    const now = {
      ...before,
      feedback: [{ verdict: 'comment', comment: 'Shorter, please.', at: 2, by: 'dashboard' }],
      preApproved: { by: 'schedule' },
      scheduleId: 'sched001',
      held: { until: 1_800_000_000_000, agentId: 'claude', reason: "Claude Code's 5-hour limit is used up" },
      outcome: { replied: true, signed: null },
      answers: [{ requestId: 'r1', stepId: 'ideas', decision: 'deny', message: 'Never touch the drafts folder.', at: 2 }],
    };
    expect(RunRecord.parse(now)).toMatchObject(now);
  });
});
