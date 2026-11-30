import type { RestartCheck, UpdateSettings, UpdateStatus } from '@dashagent/types';
import { formatBytes } from '@dashagent/ui';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { call, errorMessage, listen, useDataMode } from './data';

/**
 * M8: Dashagent's own update status, from main (`app.updates`, kept current by the `app.updates` event), and the one
 * Update dialog the sidebar notice and Settings → Updates both open.
 */
export function useUpdateStatus(): UpdateStatus | null {
  const mode = useDataMode();
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  useEffect(() => {
    let live = true;
    const stop = listen((event) => {
      if (event.name === 'app.updates') setStatus(event.payload);
    });
    call('app.updates', {}).then(
      (next) => live && setStatus(next),
      () => {},
    );
    return () => {
      live = false;
      stop();
    };
  }, [mode]);
  return status;
}

/** The dialog's state: closed, open, or open on the "runs are active" question after Restart. */
type DialogState = { open: boolean; busy: RestartCheck | null; error: string | null };

let dialog: DialogState = { open: false, busy: null, error: null };
const dialogListeners = new Set<() => void>();

function setDialog(next: Partial<DialogState>): void {
  dialog = { ...dialog, ...next };
  for (const listener of dialogListeners) listener();
}

export function useUpdateDialog(): DialogState {
  return useSyncExternalStore(
    (listener) => {
      dialogListeners.add(listener);
      return () => dialogListeners.delete(listener);
    },
    () => dialog,
  );
}

export const openUpdateDialog = () => setDialog({ open: true, busy: null, error: null });
export const closeUpdateDialog = () => setDialog({ open: false, busy: null });

/** A failed action shows in the dialog, which opens for it. */
async function attempt(action: () => Promise<unknown>): Promise<void> {
  setDialog({ error: null });
  try {
    await action();
  } catch (cause) {
    setDialog({ open: true, error: errorMessage(cause) });
  }
}

export const checkForUpdates = () => attempt(() => call('app.updatesCheck', {}));
export const downloadUpdate = () => attempt(() => call('app.updatesDownload', {}));
export const changeUpdateSettings = (patch: Partial<UpdateSettings>) => call('app.updatesSetSettings', patch);

/**
 * "Restart to update". With runs or imports going, main answers `busy` instead and the dialog asks first; `force`
 * is that question's yes.
 */
export const restartToUpdate = (force = false) =>
  attempt(async () => {
    const { busy } = await call('app.updatesInstall', force ? { force } : {});
    if (busy) setDialog({ open: true, busy });
  });

/** "2 runs and 1 import". */
export function busyText({ runs, imports }: RestartCheck): string {
  const parts = [runs > 0 && `${runs} ${runs === 1 ? 'run' : 'runs'}`, imports > 0 && `${imports} ${imports === 1 ? 'import' : 'imports'}`].filter(Boolean);
  return parts.join(' and ');
}

/** "141.5 MB", and "3.4 GB" for a download that big. */
export function downloadSize(bytes: number): string {
  const gigabyte = 1024 ** 3;
  return bytes >= gigabyte ? `${(bytes / gigabyte).toLocaleString(undefined, { maximumFractionDigits: 1 })} GB` : formatBytes(bytes);
}
