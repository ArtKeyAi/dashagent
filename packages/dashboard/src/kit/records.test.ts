import type { InputField, RecordHistoryEntry } from '@dashagent/types';
import { describe, expect, it } from 'vitest';
import { inputsFromRecord, seriesFromHistory } from './records';

const by = { kind: 'script' as const, runId: null, stepId: null };
const entry = (at: number, id: string, op: RecordHistoryEntry['op'], changes: Array<[string, unknown, unknown]>): RecordHistoryEntry => ({
  at,
  id,
  op,
  by,
  changes: changes.map(([field, from, to]) => ({ field, from: from as never, to: to as never })),
});

describe('seriesFromHistory', () => {
  it('gives a point per change of each row, carrying fields that did not change, and ends a line at a delete', () => {
    const history = [
      entry(1, 'seo tools', 'create', [['keyword', null, 'seo tools'], ['rank', null, 14], ['day', null, 1]]),
      entry(2, 'cold brew', 'create', [['keyword', null, 'cold brew'], ['rank', null, 8], ['day', null, 1]]),
      // Day 2: the rank didn't move, only the day did; the point still has rank 14.
      entry(3, 'seo tools', 'update', [['day', 1, 2]]),
      entry(4, 'seo tools', 'update', [['rank', 14, 9], ['day', 2, 3]]),
      entry(5, 'cold brew', 'delete', [['keyword', 'cold brew', null], ['rank', 8, null], ['day', 1, null]]),
    ];
    const points = seriesFromHistory(history, 'rank');
    expect(points.filter((point) => point.id === 'seo tools').map((point) => [point.day, point.value, point.at])).toEqual([
      [1, 14, 1],
      [2, 14, 3],
      [3, 9, 4],
    ]);
    expect(points.filter((point) => point.id === 'cold brew')).toHaveLength(1);
  });
});

describe('inputsFromRecord', () => {
  const input = (id: string, type: InputField['type'], options: string[] = []): InputField => ({ id, type, title: id, description: null, required: false, default: null, options });

  it('maps fields to inputs with the same id when the value fits the type', () => {
    const inputs = [input('url', 'text'), input('day', 'number'), input('tone', 'choice', ['calm', 'bold']), input('draft', 'toggle'), input('note', 'longText')];
    expect(inputsFromRecord(inputs, { url: 'https://a.example.org/', day: '3', tone: 'loud', draft: 'yes', note: 42, other: 'x', rating: null })).toEqual({
      url: 'https://a.example.org/',
      day: 3,
      note: '42',
    });
  });
});
