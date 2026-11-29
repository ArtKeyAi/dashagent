import { randomUUID } from 'node:crypto';
import type { DesktopAction, SuiteId, SuiteShortcuts } from '@dashagent/types';
import type { Emit, HandlerGroup } from '../handlers';

/** Main draws an icon and writes two files, or opens a window: well under a second. */
const ANSWER_MS = 15_000;

type Waiting = { resolve: (shortcuts: SuiteShortcuts | null) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> };

/**
 * M6e: the chat's way to a suite's shortcut and its own window. Only main can do either, so this asks it with a
 * `suites.desktop` event and waits for its `system.desktopDone`, so the chat says what really happened.
 */
export function createDesktopService(deps: {
  emit: Emit;
  /** Throws when the suite isn't in the app (`suites.get`'s own message). */
  check: (suiteId: SuiteId) => Promise<unknown>;
  answerMs?: number;
}): HandlerGroup<'suites.createShortcut' | 'suites.openWindow' | 'system.desktopDone'> {
  const waiting = new Map<string, Waiting>();

  async function ask(suiteId: SuiteId, action: DesktopAction): Promise<SuiteShortcuts | null> {
    await deps.check(suiteId);
    const requestId = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        waiting.delete(requestId);
        reject(new Error("Dashagent didn't answer. Try again from the suite's More menu."));
      }, deps.answerMs ?? ANSWER_MS);
      waiting.set(requestId, { resolve, reject, timer });
      deps.emit({ name: 'suites.desktop', payload: { requestId, suiteId, action } });
    });
  }

  return {
    'suites.createShortcut': async ({ suiteId }) => {
      const shortcuts = await ask(suiteId, 'shortcut');
      if (!shortcuts) throw new Error('Dashagent wrote no shortcut.');
      return shortcuts;
    },
    'suites.openWindow': async ({ suiteId }) => {
      await ask(suiteId, 'window');
      return {};
    },
    'system.desktopDone': ({ requestId, error, shortcuts }) => {
      const entry = waiting.get(requestId);
      if (!entry) return {};
      waiting.delete(requestId);
      clearTimeout(entry.timer);
      if (error) entry.reject(new Error(error));
      else entry.resolve(shortcuts);
      return {};
    },
  };
}
