import { describe, expect, it } from 'vitest';
import { foldUnchanged, lineDiff } from './line-diff';

const kinds = (before: string | null, after: string | null) => lineDiff(before, after).lines.map((l) => `${l.kind}:${l.text}`);

describe('lineDiff', () => {
  it('lines up an inserted step and keeps line numbers on both sides', () => {
    const { lines, approximate } = lineDiff('a\nb\nc\n', 'a\nb\nx\nc\n');
    expect(approximate).toBe(false);
    expect(lines.map((l) => `${l.kind}:${l.text}`)).toEqual(['same:a', 'same:b', 'add:x', 'same:c']);
    expect(lines.at(-1)).toMatchObject({ before: 3, after: 4 });
  });

  it('shows a changed line as removed, then added, and a new file as all added', () => {
    expect(kinds('a\nold\nz', 'a\nnew\nz')).toEqual(['same:a', 'del:old', 'add:new', 'same:z']);
    expect(kinds(null, 'one\ntwo\n')).toEqual(['add:one', 'add:two']);
  });

  it('gives up lining up past the cell budget, and says so', () => {
    const before = Array.from({ length: 50 }, (_, i) => `old ${i}`).join('\n');
    const after = Array.from({ length: 50 }, (_, i) => `new ${i}`).join('\n');
    const { lines, approximate } = lineDiff(before, after, 100);
    expect(approximate).toBe(true);
    expect(lines.slice(0, 50).every((l) => l.kind === 'del')).toBe(true);
  });
});

describe('foldUnchanged', () => {
  it('keeps three lines of context and folds the rest', () => {
    const before = Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\n');
    const after = before.replace('line 10', 'line ten');
    const rows = foldUnchanged(lineDiff(before, after).lines);
    expect(rows[0]).toEqual({ kind: 'skip', count: 7, from: 0 });
    expect(rows.at(-1)).toEqual({ kind: 'skip', count: 6, from: 15 });
  });
});
