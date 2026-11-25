import { existsSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import type { AppApi, Handlers } from '@dashagent/types';
import { app, dialog, shell, type BrowserWindow } from 'electron';

/** Where pipeline folders live. The orchestrator gets the same folder through its environment. */
export function pipelinesDir(): string {
  return process.env['DASHAGENT_PIPELINES_DIR'] ?? join(app.getPath('home'), 'Dashagent');
}

/** The UI may only open or reveal what sits inside the pipelines folder. */
function checked(path: string): string {
  const full = resolve(path);
  const rel = relative(pipelinesDir(), full);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) throw new Error('Only files inside the pipelines folder can be opened.');
  if (!existsSync(full)) throw new Error('That file no longer exists.');
  return full;
}

export function fileHandlers(window: () => BrowserWindow | null): Pick<Handlers<AppApi>, 'files.open' | 'files.reveal' | 'files.pickFolder' | 'files.pickFile'> {
  return {
    'files.open': async ({ path }) => {
      const error = await shell.openPath(checked(path));
      if (error) throw new Error(error);
      return {};
    },
    'files.reveal': ({ path }) => {
      shell.showItemInFolder(checked(path));
      return {};
    },
    'files.pickFolder': async ({ title }) => {
      const owner = window();
      const options = { title, properties: ['openDirectory' as const] };
      const result = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options);
      return { path: result.canceled ? null : (result.filePaths[0] ?? null) };
    },
    'files.pickFile': async ({ title, extensions }) => {
      const owner = window();
      const filters = extensions.length > 0 ? [{ name: 'Import sources', extensions }] : [];
      const options = { title, properties: ['openFile' as const], filters };
      const result = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options);
      return { path: result.canceled ? null : (result.filePaths[0] ?? null) };
    },
  };
}
