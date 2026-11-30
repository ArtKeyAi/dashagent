import type { EventOf, OrchestratorEvents } from '@dashagent/types';
import { describe, expect, it } from 'vitest';
import { dashboardRefusal } from '../chat/tools';
import { createDesktopService } from './desktop';

const SHORTCUTS = { desktop: 'C:\\Users\\me\\Desktop\\Blog.lnk', menu: 'C:\\Users\\me\\Start Menu\\Blog.lnk', already: false };

function setup(answerMs?: number) {
  const events: Array<EventOf<OrchestratorEvents>> = [];
  const service = createDesktopService({
    emit: (event) => events.push(event),
    check: async (suiteId) => {
      if (suiteId !== 'abcd1234') throw new Error('That suite is no longer in the app.');
    },
    ...(answerMs ? { answerMs } : {}),
  });
  const asked = () => {
    const event = events.at(-1);
    if (event?.name !== 'suites.desktop') throw new Error('No request was sent.');
    return event.payload;
  };
  return { service, events, asked };
}

describe('the suite desktop requests', () => {
  it("asks main and returns what main answers, so the chat reports what really happened", async () => {
    const { service, asked } = setup();
    const creating = service['suites.createShortcut']({ suiteId: 'abcd1234' });
    await Promise.resolve();
    expect(asked()).toMatchObject({ suiteId: 'abcd1234', action: 'shortcut' });
    service['system.desktopDone']({ requestId: asked().requestId, error: null, shortcuts: SHORTCUTS });
    await expect(creating).resolves.toEqual(SHORTCUTS);

    const opening = service['suites.openWindow']({ suiteId: 'abcd1234' });
    await Promise.resolve();
    expect(asked().action).toBe('window');
    service['system.desktopDone']({ requestId: asked().requestId, error: "Windows didn't write it.", shortcuts: null });
    await expect(opening).rejects.toThrow("Windows didn't write it.");
  });

  it("is refused in a chat turn a dashboard's message started", () => {
    for (const method of ['suites.createShortcut', 'suites.openWindow'] as const) expect(dashboardRefusal(method, { suiteId: 'abcd1234' })).toContain('Only you');
  });

  it('refuses a suite that is gone before asking, and gives up when main never answers', async () => {
    const { service, events } = setup(20);
    await expect(service['suites.createShortcut']({ suiteId: 'zzzz9999' })).rejects.toThrow('no longer in the app');
    expect(events).toEqual([]);
    await expect(service['suites.openWindow']({ suiteId: 'abcd1234' })).rejects.toThrow("didn't answer");
    // A late answer is ignored.
    expect(service['system.desktopDone']({ requestId: 'late', error: null, shortcuts: null })).toEqual({});
  });
});
