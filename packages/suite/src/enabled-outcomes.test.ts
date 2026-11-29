import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadSuite } from './load';
import { RunRecord } from './run/records';

/** M6: `outcomes:` fields, and the run record's fields (M6d: `autoApprove`, kind `action`). */

const temps: string[] = [];

async function folderWith(yaml: string[]): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dashagent-m6-format-'));
  temps.push(dir);
  await mkdir(join(dir, 'agents'));
  for (const name of ['writer', 'editor', 'outreach']) await writeFile(join(dir, 'agents', `${name}.md`), `---\ndescription: The ${name}.\n---\nDo the work.\n`);
  await writeFile(join(dir, 'AGENTS.md'), '# Outcomes\n');
  await writeFile(join(dir, 'suite.yaml'), yaml.join('\n'));
  return dir;
}

afterEach(async () => {
  await Promise.all(temps.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('outcomes', () => {
  it('load into declares, and a collection called outcomes is refused with its line', async () => {
    const result = await loadSuite(
      await folderWith([
        'name: Outcomes',
        'outcomes:',
        '  replied: { type: toggle, title: Got a reply }',
        '  signed: { type: choice, options: [yes, no, pending], title: Contract signed }',
      ]),
    );
    if (!result.ok) throw new Error(JSON.stringify(result.problems));
    expect(result.suite.declares.outcomes).toEqual([
      { id: 'replied', type: 'toggle', title: 'Got a reply', description: null, required: false, default: null, options: [] },
      { id: 'signed', type: 'choice', title: 'Contract signed', description: null, required: false, default: null, options: ['yes', 'no', 'pending'] },
    ]);
    const refused = await loadSuite(await folderWith(['name: Reserved', 'collections:', '  outcomes: { fields: { note: { type: text } } }']));
    if (refused.ok) throw new Error('expected problems');
    expect(refused.problems).toEqual([{ file: 'suite.yaml', line: 3, message: '"outcomes" is reserved for run outcomes. Give this collection another name.' }]);
  });
});

describe('run records', () => {
  it('read one with only the required fields, and one with every optional field', () => {
    const before = {
      version: 1,
      id: 'abcd1234',
      suiteId: 'efgh5678',
      kind: 'suite',
      number: 3,
      status: 'completed',
      agentId: 'claude',
      mode: 'acceptEdits',
      autoApprove: false,
      inputs: {},
      startedAt: 1,
      endedAt: 2,
      plan: [{ id: 'writer', agent: 'writer' }],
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
      kind: 'action',
      action: { name: 'publish' },
      feedback: [{ verdict: 'comment', comment: 'Shorter, please.', at: 2, by: 'dashboard' }],
      preApproved: { by: 'schedule' },
      scheduleId: 'sched001',
      held: { until: 1_800_000_000_000, agentId: 'claude', reason: "Claude Code's 5-hour limit is used up" },
      outcome: { replied: true, signed: null },
      answers: [{ requestId: 'r1', stepId: 'writer', decision: 'deny', message: 'Never touch the drafts folder.', at: 2 }],
    };
    expect(RunRecord.parse(now)).toMatchObject(now);
  });
});
