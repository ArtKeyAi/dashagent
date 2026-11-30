import type { AppApi, AppEvent, Handlers, OrchestratorApi, UpdateRequest, UpdateStatus } from '@dashagent/types';
import { app } from 'electron';

/**
 * M8: Dashagent's own updates (T3 builds it on electron-updater). Until then every build reports `unsupported`, and the
 * chat's requests get the same answer.
 */

type UpdaterMethod = 'app.updates' | 'app.updatesCheck' | 'app.updatesDownload' | 'app.updatesInstall' | 'app.updatesSetSettings';

export interface Updater {
  handlers: Pick<Handlers<AppApi>, UpdaterMethod>;
  /** Answers the chat's `app.updateRequest` with `system.updateDone`. */
  answer(request: UpdateRequest): Promise<void>;
  /** Starts the automatic checks once the app is ready. */
  start(): void;
}

export interface UpdaterDeps {
  request: <M extends keyof OrchestratorApi>(method: M, params: unknown) => Promise<unknown>;
  broadcast: (event: AppEvent) => void;
}

export function createUpdater(deps: UpdaterDeps): Updater {
  const status = (): UpdateStatus => ({
    phase: 'unsupported',
    currentVersion: app.getVersion(),
    version: null,
    notes: null,
    bytes: null,
    percent: null,
    manualUrl: null,
    message: "Updates aren't built yet.",
    lastChecked: null,
    settings: { autoCheck: true, channel: 'stable' },
  });
  return {
    handlers: {
      'app.updates': () => status(),
      'app.updatesCheck': () => status(),
      'app.updatesDownload': () => status(),
      'app.updatesInstall': () => ({ busy: null }),
      'app.updatesSetSettings': () => status(),
    },
    async answer({ requestId }) {
      await deps.request('system.updateDone', { requestId, error: null, status: status() }).catch(() => {});
    },
    start() {},
  };
}
