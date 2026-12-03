import { statSync } from 'node:fs';
import { copyFile, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import type { AppApi, ExportSource, FilesAsk, Handlers, ImportedFile, ImportOptions, OrchestratorApi, Params, Result, SuiteId } from '@halfdesk/types';
import { app, dialog, shell, type BrowserWindow } from 'electron';
import { createExported } from './exported';
import { pickFiles } from './files';

/**
 * Files from outside a suite (2026-12-03): main shows the Open and Save dialogs, so the user picks every location.
 * An import's picks (or a drop's files) go to the orchestrator, which copies them into the suite's `inbox/`; an export
 * is written here, where the user saved it, and remembered so the dashboard may open or reveal that file and no other.
 * The host relays a dashboard's calls to these handlers; the chat asks through the orchestrator (`files.ask`).
 */

type TransferRequest = <M extends 'system.importFiles' | 'system.filesDone' | 'dashboards.filePath'>(
  method: M,
  params: Params<OrchestratorApi, M>,
) => Promise<Result<OrchestratorApi, M>>;

type Methods = 'files.import' | 'files.importPaths' | 'files.export' | 'files.openExported' | 'files.revealExported';

/** The Save dialog's suggestion: the name without what Windows refuses in a name. */
const dialogName = (name: string) => name.replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '-').replace(/[. ]+$/, '') || 'export';
const samePath = (a: string, b: string) =>
  process.platform === 'linux' ? resolve(a) === resolve(b) : resolve(a).toLowerCase() === resolve(b).toLowerCase();

export function createTransfer(window: () => BrowserWindow | null, request: TransferRequest) {
  const exported = createExported();

  async function importPicked(suiteId: SuiteId, { accept, multiple, title }: ImportOptions): Promise<ImportedFile[]> {
    const extensions = (accept ?? []).map((extension) => extension.replace(/^\./, '').toLowerCase());
    const paths = await pickFiles(window(), {
      title: title ?? (multiple ? 'Import files' : 'Import a file'),
      extensions,
      filterName: extensions.map((extension) => extension.toUpperCase()).join(', '),
      multiple: multiple ?? false,
    });
    if (paths.length === 0) return [];
    return request('system.importFiles', { suiteId, sources: paths, ...(extensions.length > 0 ? { accept: extensions } : {}) });
  }

  async function exportTo(suiteId: SuiteId, source: ExportSource): Promise<string | null> {
    // A suite file is found first, so a wrong `from` says so before any dialog.
    const from = source.from === undefined ? null : (await request('dashboards.filePath', { suiteId, path: source.from })).path;
    if (from && !statSync(from).isFile()) throw new Error(`"${source.from}" isn't a file.`);

    const name = dialogName(source.name);
    const extension = extname(name).slice(1);
    const filters = extension ? [{ name: `${extension.toUpperCase()} file`, extensions: [extension] }, { name: 'All files', extensions: ['*'] }] : [];
    const options = { title: 'Export', defaultPath: join(app.getPath('downloads'), name), filters };
    const owner = window();
    const result = owner ? await dialog.showSaveDialog(owner, options) : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) return null;

    const target = result.filePath;
    if (from) {
      // Saved over the very file it exports: there's nothing to copy.
      if (!samePath(from, target)) await copyFile(from, target);
    } else {
      await writeFile(target, source.base64 !== undefined ? Buffer.from(source.base64, 'base64') : Buffer.from(source.text ?? '', 'utf8'));
    }
    exported.remember(suiteId, target);
    return target;
  }

  const handlers: Pick<Handlers<AppApi>, Methods> = {
    'files.import': ({ suiteId, ...options }) => importPicked(suiteId, options),
    'files.importPaths': ({ suiteId, paths, accept }) => request('system.importFiles', { suiteId, sources: paths, ...(accept ? { accept } : {}) }),
    'files.export': async ({ suiteId, ...source }) => ({ path: await exportTo(suiteId, source) }),
    'files.openExported': async ({ suiteId, path }) => {
      const error = await shell.openPath(exported.check(suiteId, path));
      if (error) throw new Error(error);
      return {};
    },
    'files.revealExported': ({ suiteId, path }) => {
      shell.showItemInFolder(exported.check(suiteId, path));
      return {};
    },
  };

  /** The chat's ask: the same dialog and the same import or export, then the outcome back to the orchestrator. */
  async function answer(ask: FilesAsk): Promise<void> {
    let reply: { error: string | null; imported: ImportedFile[] | null; exported: string | null } = { error: null, imported: null, exported: null };
    try {
      if (ask.kind === 'import') reply = { ...reply, imported: await importPicked(ask.suiteId, ask) };
      else reply = { ...reply, exported: await exportTo(ask.suiteId, ask) };
    } catch (error) {
      reply = { ...reply, error: (error as Error).message.slice(0, 2000) };
    }
    await request('system.filesDone', { requestId: ask.requestId, ...reply }).catch(() => {});
  }

  return { handlers, answer };
}
