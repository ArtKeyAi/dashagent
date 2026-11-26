import type { EditOp, StepInfo } from '@dashagent/types';
import { describe, expect, it } from 'vitest';
import { draftSteps, fileTree, moved, splitFrontMatter, stepOps, workflowId, type DraftStep } from './ops';

const step = (id: string, enabled = true): StepInfo => ({ id, agent: id, title: id, tier: 'standard', gate: null, outputs: [], locks: [], enabled });

/** Applies ops the way the service does, each seeing the ones before, to a list of step ids. */
function apply(ids: string[], ops: EditOp[]): string[] {
  const list = ids.map((id) => ({ id, on: !id.endsWith('-off') }));
  for (const op of ops) {
    if (op.op === 'step.remove') list.splice(op.index, 1);
    if (op.op === 'step.move') list.splice(op.to, 0, ...list.splice(op.from, 1));
    if (op.op === 'step.toggle') list[op.index]!.on = op.enabled;
    if (op.op === 'step.add') list.splice(op.index ?? list.length, 0, { id: op.step.agent!, on: true });
  }
  return list.map((s) => (s.on ? s.id.replace(/-off$/, '') : `${s.id.replace(/-off$/, '')}-off`));
}

describe('stepOps', () => {
  it('turns a draft with removals, moves, switches and additions into ops that reach it', () => {
    const loaded = [step('a'), step('b'), step('c'), step('d-off', false), step('e')];
    const draft = draftSteps(loaded);
    const [a, b, , d, e] = draft as [DraftStep, DraftStep, DraftStep, DraftStep, DraftStep];
    const next: DraftStep[] = [
      { ...e },
      { key: 'n1', kind: 'new', step: { agent: 'x' }, enabled: true },
      { ...a, enabled: false },
      { ...d, enabled: true },
      { key: 'n2', kind: 'new', step: { agent: 'y' }, enabled: false },
      { ...b },
    ];
    const ops = stepOps('default', loaded.length, next);
    expect(apply(['a', 'b', 'c', 'd-off', 'e'], ops)).toEqual(['e', 'x', 'a-off', 'd', 'y-off', 'b']);
    expect(ops[0]).toEqual({ op: 'step.remove', workflow: 'default', index: 2 });
  });

  it('sends nothing for an unchanged draft', () => {
    const loaded = [step('a'), step('b', false)];
    expect(stepOps('w', 2, draftSteps(loaded))).toEqual([]);
  });

  it('moves one item for Alt+arrow', () => {
    expect(moved(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
    expect(moved(['a', 'b'], 0, -1)).toEqual(['a', 'b']);
  });
});

describe('splitFrontMatter', () => {
  it('keeps the front matter byte for byte and splits off the body', () => {
    const text = '---\r\ntone: Friendly\r\nlength: 300\r\n---\r\n# Your preferences\n\nWarm.\n';
    const { head, body } = splitFrontMatter(text);
    expect(head).toBe('---\r\ntone: Friendly\r\nlength: 300\r\n---\r\n');
    expect(body).toBe('# Your preferences\n\nWarm.\n');
    expect(splitFrontMatter('# No front matter\n')).toEqual({ head: '', body: '# No front matter\n' });
  });
});

describe('workflowId and fileTree', () => {
  it('makes a workflow id from a title, avoiding taken ones', () => {
    expect(workflowId('Pitch a backlink!', ['pitch-a-backlink'])).toBe('pitch-a-backlink-2');
    expect(workflowId('2024 Übersicht')).toBe('ubersicht');
  });

  it('lists folders before files', () => {
    const file = (path: string) => ({ path, size: 1, modifiedAt: 0, readOnly: null });
    const tree = fileTree([file('pipeline.yaml'), file('agents/writer.md'), file('agents/sub/x.md'), file('AGENTS.md')]);
    expect(tree.map((n) => n.name)).toEqual(['agents', 'AGENTS.md', 'pipeline.yaml']);
    const agents = tree[0]!;
    expect(agents.kind === 'folder' && agents.children.map((n) => n.name)).toEqual(['sub', 'writer.md']);
  });
});
