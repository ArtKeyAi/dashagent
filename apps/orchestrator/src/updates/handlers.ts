import { randomUUID } from 'node:crypto';
import type { ImportStatus, RestartCheck, UpdateAction, UpdateSettings, UpdateStatus } from '@dashagent/types';
import type { ServiceContext } from '../context';
import type { HandlerGroup } from '../handlers';

type UpdatesMethod =
  | 'updates.status'
  | 'updates.check'
  | 'updates.download'
  | 'updates.install'
  | 'updates.setSettings'
  | 'updates.restartCheck'
  | 'system.updateDone';

/**
 * How long main may take. A check reads the feed (with electron-updater's own retries); the rest answer at once: a
 * download answers once it starts, and an install before the orchestrator stops.
 */
const ANSWER_MS: Record<UpdateAction, number> = { status: 15_000, check: 90_000, download: 15_000, install: 15_000, settings: 15_000 };

/** An import still at work: a restart would cut it off. Reviews waiting for the user survive it. */
const WORKING: ReadonlySet<ImportStatus> = new Set(['fetching', 'reading', 'importing', 'building']);

type Waiting = { resolve: (status: UpdateStatus) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> };

/**
 * M8: the chat's way to Dashagent's own updates. Only main runs the updater, so each method asks it with an
 * `app.updateRequest` event and waits for its `system.updateDone`, so the chat says what really happened (as M6e's
 * shortcuts do). `updates.restartCheck` is the orchestrator's own: what a restart would interrupt.
 */
export function createUpdatesHandlers(
  context: Pick<ServiceContext, 'emit' | 'call'>,
  options: { answerMs?: number } = {},
): HandlerGroup<UpdatesMethod> {
  const waiting = new Map<string, Waiting>();

  function ask(action: UpdateAction, settings?: Partial<UpdateSettings>): Promise<UpdateStatus> {
    const requestId = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        waiting.delete(requestId);
        reject(new Error("Dashagent didn't answer about its updates. Try again, or use Settings → Updates."));
      }, options.answerMs ?? ANSWER_MS[action]);
      waiting.set(requestId, { resolve, reject, timer });
      context.emit({ name: 'app.updateRequest', payload: { requestId, action, ...(settings ? { settings } : {}) } });
    });
  }

  async function restartCheck(): Promise<RestartCheck> {
    const [activity, imports] = await Promise.all([
      context.call('activity.list', {}),
      context.call('imports.list', {}),
    ]);
    // Live work only: a run's steps and its coordinator, counted once per run. A run waiting for the user resumes.
    const runs = new Set(activity.filter((item) => (item.kind === 'step' || item.kind === 'coordinator') && item.runId).map((item) => item.runId));
    return { runs: runs.size, imports: imports.filter((item) => WORKING.has(item.status)).length };
  }

  return {
    'updates.status': () => ask('status'),
    'updates.check': () => ask('check'),
    'updates.download': () => ask('download'),
    'updates.install': () => ask('install'),
    'updates.setSettings': (settings) => ask('settings', settings),
    'updates.restartCheck': () => restartCheck(),
    'system.updateDone': ({ requestId, error, status }) => {
      const entry = waiting.get(requestId);
      if (!entry) return {};
      waiting.delete(requestId);
      clearTimeout(entry.timer);
      if (error) entry.reject(new Error(error));
      else if (status) entry.resolve(status);
      else entry.reject(new Error('Dashagent gave no update status.'));
      return {};
    },
  };
}
