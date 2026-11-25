import { describe, expect, it } from 'vitest';
import { mergeSummary, planMerge } from './merge';

describe('planMerge', () => {
  it('decides each file from base, ours and theirs, and leaves generated files out', () => {
    const base = { same: 'a', theirs: 'a', ours: 'a', both: 'a', gone: 'a', delMod: 'a', modDel: 'a', bothGone: 'a', '.claude/agents/x.md': 'a' };
    const ours = { same: 'a', theirs: 'a', ours: 'b', both: 'b', gone: 'a', delMod: 'b', bothNew: 'n1', mine: 'm', '.claude/agents/x.md': 'z' };
    const theirs = { same: 'a', theirs: 'c', ours: 'a', both: 'c', modDel: 'c', added: 'n', bothNew: 'n2', '.claude/agents/x.md': 'y' };
    const plan = planMerge(base, ours, theirs, (path) => path.startsWith('.claude/'));
    expect(Object.fromEntries(plan.map((step) => [step.path, step.action]))).toEqual({
      same: 'unchanged',
      theirs: 'takeTheirs',
      ours: 'keepOurs',
      both: 'merge',
      gone: 'removed',
      delMod: 'clash',
      modDel: 'clash',
      bothGone: 'unchanged',
      added: 'added',
      bothNew: 'merge',
      mine: 'keepOurs',
    });
    expect(mergeSummary(plan, ['both'])).toEqual({
      updated: ['theirs', 'bothNew'],
      added: ['added'],
      removed: ['gone'],
      clashes: ['both', 'delMod', 'modDel'],
    });
  });
});
