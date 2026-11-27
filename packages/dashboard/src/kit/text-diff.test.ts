import { describe, expect, it } from 'vitest';
import { diffStats, diffWords, foldEqual, words, type DiffPart } from './text-diff';

const side = (parts: DiffPart[], drop: 'insert' | 'delete') => parts.filter((part) => part.op !== drop).map((part) => part.text).join('');

/** The invariant every diff keeps: equal + delete rebuilds before, equal + insert rebuilds after. */
function expectRebuilds(before: string, after: string, parts: DiffPart[]) {
  expect(side(parts, 'insert')).toBe(before);
  expect(side(parts, 'delete')).toBe(after);
}

const clause = (n: number) =>
  `Clause ${n}. The supplier shall deliver the goods within ${n + 10} days of the order. Late delivery entitles the buyer to a credit of ${n}% per week.`;

describe('diffWords', () => {
  it('rebuilds both texts exactly, whitespace and line breaks included', () => {
    const cases: Array<[string, string]> = [
      ['', ''],
      ['', 'New text.'],
      ['Old text.', ''],
      ['same', 'same'],
      ['The quick brown fox.\n\nIt jumps.', 'The slow red fox.\n\nIt  jumps over the dog.\n'],
      ['a\r\nb\r\n', 'a\r\nc\r\n'],
      ['Termination: 30 days notice.', 'Termination: sixty (60) days written notice, by email.'],
      ['コーヒーショップの営業時間', 'コーヒー店の営業時間'],
      ['Café crème, s’il vous plaît.', 'Café noir, s’il vous plaît!'],
    ];
    for (const [before, after] of cases) expectRebuilds(before, after, diffWords(before, after));
  });

  it('marks only the words that changed, and a replaced phrase as one removal then one addition', () => {
    expect(diffWords('The supplier shall deliver the goods.', 'The vendor shall deliver the goods.')).toEqual([
      { op: 'equal', text: 'The ' },
      { op: 'delete', text: 'supplier' },
      { op: 'insert', text: 'vendor' },
      { op: 'equal', text: ' shall deliver the goods.' },
    ]);
    expect(diffWords('pay the quick brown fee', 'pay a slow red fee')).toEqual([
      { op: 'equal', text: 'pay ' },
      { op: 'delete', text: 'the quick brown' },
      { op: 'insert', text: 'a slow red' },
      { op: 'equal', text: ' fee' },
    ]);
  });

  it('shows texts too different to line up as removed, then added', () => {
    const before = 'one two three four five six';
    const after = 'alpha beta gamma delta epsilon zeta';
    const parts = diffWords(before, after, { maxCells: 4 });
    expectRebuilds(before, after, parts);
    expect(parts).toEqual([
      { op: 'delete', text: before },
      { op: 'insert', text: after },
    ]);
  });

  it('diffs a 5,000-word document with a few edits quickly', () => {
    const before = Array.from({ length: 200 }, (_, i) => clause(i + 1)).join(' ');
    const after = before.replace('Clause 17. The supplier', 'Clause 17. The vendor').replace('credit of 150%', 'credit of 15%').concat(' Clause 201. Added.');
    expect(words(before).filter((piece) => /\S/.test(piece)).length).toBeGreaterThan(5000);
    const started = performance.now();
    const parts = diffWords(before, after);
    expect(performance.now() - started).toBeLessThan(1000);
    expectRebuilds(before, after, parts);
    expect(diffStats(parts)).toEqual({ added: 5, removed: 2 });
  });
});

describe('foldEqual', () => {
  const long = Array.from({ length: 120 }, (_, i) => `w${i}`).join(' ');

  it('keeps the words next to the changes and hides the rest', () => {
    const middle = foldEqual(long, 'middle')!;
    expect(middle.head + middle.hidden + middle.tail).toBe(long);
    expect(middle.count).toBe(60);
    expect(middle.head.trim().split(' ')).toHaveLength(30);
    const first = foldEqual(long, 'first')!;
    expect(first.head).toBe('');
    expect(first.tail.trim().split(' ')).toHaveLength(30);
    expect(foldEqual('a short stretch', 'middle')).toBeNull();
  });
});
