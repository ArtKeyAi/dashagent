import { existsSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import type { AppApi, Handlers } from '@halfdesk/types';
import { app, dialog, shell, type BrowserWindow } from 'electron';

/** Where suite folders live. The orchestrator gets the same folder through its environment. */
export function suitesDir(): string {
  return process.env['HALFDESK_SUITES_DIR'] ?? join(app.getPath('home'), 'Halfdesk');
}

/** Files the user picked in a save dialog (an export): `files.reveal` may show them wherever they are. */
const saved = new Set<string>();

/** The UI may only open or reveal what sits inside the suites folder (and reveal a file it was told to save). */
function checked(path: string, reveal = false): string {
  const full = resolve(path);
  const rel = relative(suitesDir(), full);
  const outside = rel === '' || rel.startsWith('..') || isAbsolute(rel);
  if (outside && !(reveal && saved.has(full))) throw new Error('Only files inside the suites folder can be opened.');
  if (!existsSync(full)) throw new Error('That file no longer exists.');
  return full;
}

/** The system's Open dialog over `owner` (when there is one): the files picked, none when the user cancels. */
export async function pickFiles(
  owner: BrowserWindow | null,
  { title, extensions, filterName, multiple }: { title: string; extensions: string[]; filterName: string; multiple: boolean },
): Promise<string[]> {
  const filters = extensions.length > 0 ? [{ name: filterName, extensions }] : [];
  const properties: Array<'openFile' | 'multiSelections'> = multiple ? ['openFile', 'multiSelections'] : ['openFile'];
  const options = { title, properties, filters };
  const result = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options);
  return result.canceled ? [] : result.filePaths;
}

export function fileHandlers(
  window: () => BrowserWindow | null,
): Pick<Handlers<AppApi>, 'files.open' | 'files.reveal' | 'files.pickFolder' | 'files.pickFile' | 'files.pickSave'> {
  return {
    'files.open': async ({ path }) => {
      const error = await shell.openPath(checked(path));
      if (error) throw new Error(error);
      return {};
    },
    'files.reveal': ({ path }) => {
      shell.showItemInFolder(checked(path, true));
      return {};
    },
    'files.pickFolder': async ({ title }) => {
      const owner = window();
      const options = { title, properties: ['openDirectory' as const] };
      const result = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options);
      return { path: result.canceled ? null : (result.filePaths[0] ?? null) };
    },
    'files.pickFile': async ({ title, extensions }) => {
      const [path] = await pickFiles(window(), { title, extensions, filterName: 'Import sources', multiple: false });
      return { path: path ?? null };
    },
    'files.pickSave': async ({ title, name, extensions }) => {
      const owner = window();
      const filters = extensions.length > 0 ? [{ name: 'AI Suite', extensions }] : [];
      const options = { title, defaultPath: join(app.getPath('documents'), name), filters };
      const result = owner ? await dialog.showSaveDialog(owner, options) : await dialog.showSaveDialog(options);
      if (result.canceled || !result.filePath) return { path: null };
      saved.add(resolve(result.filePath));
      return { path: result.filePath };
    },
  };
}
