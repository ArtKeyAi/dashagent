import type { AttentionItem } from '@dashagent/types';
import { describe, expect, it, vi } from 'vitest';

const toasts = vi.hoisted(() => {
  class FakeNotification {
    static isSupported = () => true;
    closed = false;
    handlers: Record<string, () => void> = {};
    constructor(readonly options: { title: string; body: string }) {}
    on(name: string, handler: () => void) {
      this.handlers[name] = handler;
    }
    show() {
      toasts.shown.push(this);
    }
    close() {
      this.closed = true;
    }
  }
  const toasts = { FakeNotification, shown: [] as FakeNotification[] };
  return toasts;
});
vi.mock('electron', () => ({ Notification: toasts.FakeNotification }));

const { createNotifier } = await import('./notify');

const item = (id: string, kind: AttentionItem['kind'] = 'gate'): AttentionItem => ({
  id,
  kind,
  pipelineId: 'blog0001',
  pipelineName: 'Blog',
  title: `Publish a post · Run ${id}`,
  runId: null,
  scheduleId: null,
  scheduled: false,
  since: 0,
});

describe('notifications', () => {
  it('notifies each new item once, only while the window is not active, and a click opens its pipeline', () => {
    toasts.shown.length = 0;
    let active = false;
    const open = vi.fn();
    const notifier = createNotifier({ isWindowActive: () => active, open });

    notifier.update([item('1')], true);
    notifier.update([item('1'), item('2', 'review')], true);
    expect(toasts.shown.map((toast) => toast.options)).toEqual([
      { title: 'Waiting for your approval', body: 'Blog · Publish a post · Run 1' },
      { title: 'Review a chat edit', body: 'Blog · Publish a post · Run 2' },
    ]);

    // Seen while you were looking: it never notifies later.
    active = true;
    notifier.update([item('1'), item('2'), item('3')], true);
    active = false;
    notifier.update([item('1'), item('2'), item('3')], true);
    expect(toasts.shown).toHaveLength(2);

    toasts.shown[0]!.handlers['click']!();
    expect(open).toHaveBeenCalledWith('blog0001');
  });

  it('a list read at start only marks items seen, and a resolved item closes its toast', () => {
    toasts.shown.length = 0;
    const notifier = createNotifier({ isWindowActive: () => false, open: vi.fn() });

    notifier.update([item('1')], false);
    notifier.update([item('1'), item('2')], true);
    expect(toasts.shown.map((toast) => toast.options.body)).toEqual(['Blog · Publish a post · Run 2']);

    notifier.update([item('1')], true);
    expect(toasts.shown[0]!.closed).toBe(true);
  });

  it("a done-check instance records its toasts and never creates a real one (M6b: Electron would write a Start-menu shortcut)", () => {
    toasts.shown.length = 0;
    const recorded: Array<{ title: string; body: string }> = [];
    const notifier = createNotifier({ isWindowActive: () => false, open: vi.fn(), record: (toast) => recorded.push(toast) });

    notifier.update([item('1')], true);
    notifier.showTrayNotice();
    notifier.update([], true);
    notifier.closeAll();
    expect(toasts.shown).toEqual([]);
    expect(recorded.map((toast) => toast.title)).toEqual(['Waiting for your approval', 'Dashagent keeps running in the tray']);
  });
});
