import type { FrameView } from '../protocol';
import { describe, expect, it } from 'vitest';
import { createViewStore, RESTORE_MS } from './view';

const saved: FrameView = {
  page: { start: 'desk', now: 'reports' },
  'reports|tabs|pnl': { start: 'pnl', now: 'tax' },
  'bills|segmented|Show|all,unpaid': { start: 'all', now: 'unpaid' },
};

describe('the frame’s view', () => {
  it('gives a control its saved value once, and only when it starts where it started before', () => {
    const view = createViewStore();
    view.start(saved, () => {});
    expect(view.take('reports|tabs|pnl', 'pnl')).toBe('tax');
    expect(view.take('reports|tabs|pnl', 'pnl')).toBeUndefined();
    // It starts elsewhere now (its data moved, or the dashboard's default changed): the old choice isn't the user's.
    expect(view.take('bills|segmented|Show|all,unpaid', 'unpaid-only')).toBeUndefined();
    // The page is restored whatever the first page is now.
    expect(view.take('page', 'overview', true)).toBe('reports');
  });

  it('restores nothing after the first seconds', () => {
    let now = 0;
    const view = createViewStore(() => now);
    view.start(saved, () => {});
    now = RESTORE_MS + 1;
    expect(view.take('reports|tabs|pnl', 'pnl')).toBeUndefined();
  });

  it('sends the whole view once per change burst, keeping the newest entries past the limit', async () => {
    const sent: FrameView[] = [];
    const view = createViewStore();
    view.start(saved, (next) => sent.push(next));
    for (let index = 0; index < 60; index += 1) view.note(`key${index}`, { start: 'a', now: String(index) });
    view.note('page', null);
    await Promise.resolve();
    expect(sent).toHaveLength(1);
    const keys = Object.keys(sent[0]!);
    expect(keys).toHaveLength(50);
    expect(keys).toContain('key59');
    expect(keys).not.toContain('key0');
    expect(keys).not.toContain('page');
  });
});
