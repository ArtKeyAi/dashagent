import { randomUUID } from 'node:crypto';
import type { AppSettings, AppSettingsChange } from '@halfdesk/types';
import type { Emit, HandlerGroup } from './handlers';

/** Main writes a small file and, for start at login, one login item: well under a second. */
const ANSWER_MS = 15_000;

type Waiting = { resolve: (settings: AppSettings) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> };

/**
 * The chat's way to the app's own settings (start at login, the theme). Only main keeps them, so this asks it with an
 * `app.settingsRequest` event and waits for its `system.settingsDone`, so the chat says what really happened.
 */
export function createAppSettingsHandlers(deps: { emit: Emit; answerMs?: number }): HandlerGroup<'settings.get' | 'settings.set' | 'system.settingsDone'> {
  const waiting = new Map<string, Waiting>();

  function ask(change?: AppSettingsChange): Promise<AppSettings> {
    const requestId = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        waiting.delete(requestId);
        reject(new Error("Halfdesk didn't answer about its settings. Try again, or use Settings."));
      }, deps.answerMs ?? ANSWER_MS);
      waiting.set(requestId, { resolve, reject, timer });
      deps.emit({ name: 'app.settingsRequest', payload: { requestId, ...(change ? { change } : {}) } });
    });
  }

  return {
    'settings.get': () => ask(),
    'settings.set': (change) => ask(change),
    'system.settingsDone': ({ requestId, error, settings }) => {
      const entry = waiting.get(requestId);
      if (!entry) return {};
      waiting.delete(requestId);
      clearTimeout(entry.timer);
      if (error) entry.reject(new Error(error));
      else if (settings) entry.resolve(settings);
      else entry.reject(new Error('Halfdesk gave no settings.'));
      return {};
    },
  };
}
