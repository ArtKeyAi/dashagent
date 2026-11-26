import type { AttentionItem } from '@dashagent/types';
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({}));

const { createRestartLimit } = await import('./background');
const { trayMenu } = await import('./tray');

describe('background', () => {
  it('restarts the orchestrator at most 3 times in any hour', () => {
    const allow = createRestartLimit(3, 3_600_000);
    expect([0, 1_000, 2_000, 3_000].map(allow)).toEqual([true, true, true, false]);
    // The first restart is an hour old, so one more is allowed, and then none until the next ages out.
    expect(allow(3_600_000)).toBe(true);
    expect(allow(3_600_500)).toBe(false);
  });

  it('the tray menu shows what waits, opens the oldest, and offers pause only once it is known', () => {
    const waiting = [{ id: 'a', pipelineId: 'blog0001' }, { id: 'b' }] as AttentionItem[];
    const actions = { open: vi.fn(), openItem: vi.fn(), setSchedulesPaused: vi.fn(), quit: vi.fn() };
    const labels = (menu: ReturnType<typeof trayMenu>) =>
      menu.map((entry) => (entry.type === 'separator' ? '-' : `${entry.label}${entry.enabled === false ? ' (off)' : ''}`));

    expect(labels(trayMenu({ waiting: [], schedulesPaused: null }, actions))).toEqual([
      'Open Dashagent',
      '-',
      'Pause all schedules (off)',
      '-',
      'Quit Dashagent',
    ]);

    const menu = trayMenu({ waiting, schedulesPaused: true }, actions);
    expect(labels(menu)).toEqual(['Open Dashagent', '2 waiting for you', '-', 'Resume schedules', '-', 'Quit Dashagent']);
    (menu[1]!.click as () => void)();
    (menu[3]!.click as () => void)();
    expect(actions.openItem).toHaveBeenCalledWith(waiting[0]);
    expect(actions.setSchedulesPaused).toHaveBeenCalledWith(false);
  });
});
