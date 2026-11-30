import { describe, expect, it } from 'vitest';
import { undoState, type UndoFacts } from './suites';

const run = (number: number, more: Partial<UndoFacts> = {}): UndoFacts => ({ number, status: 'completed', overlapped: false, madeChanges: true, ...more });

describe('which run can be undone (M6e QA)', () => {
  it('undoes runs newest first, past later runs that changed nothing or were undone, and says why otherwise', () => {
    const runs = [run(1), run(2, { status: 'stopped', madeChanges: false }), run(3, { status: 'undone' })];
    expect(undoState(runs[0]!, runs)).toEqual({ canUndo: true, note: null });
    expect(undoState(runs[1]!, runs)).toEqual({ canUndo: false, note: "Run 2 changed no files or records, so there's nothing to undo." });
    expect(undoState(runs[2]!, runs)).toEqual({ canUndo: false, note: null });

    const later = [...runs, run(4, { status: 'failed' }), run(5)];
    expect(undoState(later[0]!, later).note).toBe('Runs 4 and 5 changed files or records after run 1. Undo them first, newest first.');
    expect(undoState(later[3]!, later).note).toBe('Run 5 changed files or records after run 4. Undo run 5 first.');
    expect(undoState(later[4]!, later).canUndo).toBe(true);

    // An overlapped run's undo keeps its file changes, so it still stands; a run going holds every undo.
    const kept = [run(1), run(2, { status: 'undone', overlapped: true })];
    expect(undoState(kept[0]!, kept).note).toBe("Run 1 can't be undone: run 2 ran alongside another run, and its file changes stayed when it was undone.");
    const going = [run(1), run(2, { status: 'running' })];
    expect(undoState(going[0]!, going)).toEqual({ canUndo: false, note: 'Nothing can be undone while run 2 is going.' });
  });
});
