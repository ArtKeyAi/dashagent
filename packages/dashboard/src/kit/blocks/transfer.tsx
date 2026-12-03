import type { ImportedFile } from '@halfdesk/types';
import { Button, cn, LoadingButton, Popover, PopoverContent, PopoverTrigger, type ButtonProps } from '@halfdesk/ui';
import { useState, type DragEvent, type ReactNode } from 'react';
import { exportFile, importDropped, importFiles, openExported, revealExported } from '../../react/actions';
import { DownloadIcon, UploadIcon } from '../icons';
import { StatusMark } from '../status-mark';

/**
 * Files from outside the suite (2026-12-03): buttons over the app's own Open and Save dialogs. The user picks every
 * location; the dashboard never names a path outside its folder.
 */

const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files');
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;
const count = (files: readonly unknown[], one: string) => (files.length === 1 ? one : `${files.length} files`);

type Outcome = { failed: boolean; text: string; path?: string };

/**
 * What a click did, in a popover on its button, so nothing beside the button moves: what arrived or where it went
 * (with Open and Show in folder after an export), or why not. A click elsewhere or Escape closes it.
 */
function Told({ outcome, onClose, children }: { outcome: Outcome | null; onClose: () => void; children: ReactNode }) {
  return (
    <Popover open={outcome !== null} onOpenChange={(open) => !open && onClose()}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="start" className="flex w-[min(360px,calc(100vw-32px))] flex-col gap-2 p-3">
        {outcome && (
          <span role="status" className="flex min-w-0 items-start gap-1.5 text-body text-fg">
            <StatusMark mark={outcome.failed ? { tone: 'failed', label: 'Failed' } : { tone: 'running', label: 'Done', done: true }} className="mt-0.5" />
            <span className="min-w-0 [overflow-wrap:anywhere]" title={outcome.path}>
              {outcome.text}
            </span>
          </span>
        )}
        {outcome?.path && <ExportedActions path={outcome.path} />}
      </PopoverContent>
    </Popover>
  );
}

/** Open and Show in folder for a file an export saved. They act only on it. */
function ExportedActions({ path }: { path: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  const act = (action: (options: { path: string }) => Promise<void>) => action({ path }).catch((error: unknown) => setFailed(messageOf(error)));
  return (
    <>
      <span className="flex gap-1 pl-5">
        <Button variant="secondary" size="sm" onClick={() => void act(openExported)}>
          Open
        </Button>
        <Button variant="ghost" size="sm" onClick={() => void act(revealExported)}>
          Show in folder
        </Button>
      </span>
      {failed && <span className="pl-5 text-caption text-fg-secondary [overflow-wrap:anywhere]">{failed}</span>}
    </>
  );
}

/**
 * Imports files into the suite's `inbox/`: a click opens the app's Open dialog, and files dropped on the button go
 * the same way. `onImport` gets what landed (each file's `path`, original `name`, `size` and `type`), for example to
 * run an action on it; a popover on the button says what arrived, or why not. Cancelling does nothing.
 */
export function ImportButton({
  accept,
  multiple = true,
  title,
  onImport,
  children = 'Import',
  variant = 'secondary',
  size,
}: {
  /** Extensions it takes, such as `['csv', 'pdf']`. Left out: any file. */
  accept?: string[];
  /** Several files at once. On by default. */
  multiple?: boolean;
  /** The Open dialog's title, in the field's words ("Add bank exports"). */
  title?: string;
  onImport?: (files: ImportedFile[]) => void | Promise<void>;
  /** The label. Defaults to "Import". */
  children?: ReactNode;
  variant?: ButtonProps['variant'];
  size?: ButtonProps['size'];
}) {
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const take = async (bring: () => Promise<ImportedFile[]>) => {
    setBusy(true);
    setOutcome(null);
    try {
      const files = await bring();
      if (files.length === 0) return;
      setOutcome({ failed: false, text: `Added ${count(files, files[0]!.name)} to the inbox.` });
      await onImport?.(files);
    } catch (error) {
      setOutcome({ failed: true, text: messageOf(error) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="inline-flex min-w-0"
      // The button is a drop zone too: taking the drop here keeps it from the dashboard-wide one.
      onDragOver={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        setOver(false);
        const files = Array.from(event.dataTransfer.files);
        if (!busy && files.length > 0) void take(() => importDropped(multiple ? files : files.slice(0, 1), accept ? { accept } : {}));
      }}
    >
      <Told outcome={outcome} onClose={() => setOutcome(null)}>
        <LoadingButton
          variant={variant}
          size={size}
          loading={busy}
          aria-live="polite"
          className={cn('transition-[outline-color] duration-150 ease-out outline-1 outline-offset-2 outline-transparent', over && 'outline-focus outline-dashed')}
          onClick={() => void take(() => importFiles({ ...(accept ? { accept } : {}), multiple, ...(title ? { title } : {}) }))}
        >
          <UploadIcon />
          {children}
        </LoadingButton>
      </Told>
    </div>
  );
}

type Data = string | ArrayBuffer | ArrayBufferView;

/**
 * Saves a file to the user's computer through the app's Save dialog, with `name` suggested. Give `data` (text or
 * bytes, or a function that makes them at the click, such as a CSV of the rows on screen) or `from` (a file of the
 * suite folder). Once saved, a popover on the button says where, with Open and Show in folder.
 */
export function ExportButton({
  name,
  data,
  from,
  onExport,
  children = 'Export',
  variant = 'secondary',
  size,
}: {
  /** The file name the Save dialog suggests, such as `q3-report.csv`. */
  name: string;
  data?: Data | (() => Data | Promise<Data>);
  /** A file of the suite folder, such as `reports/q3.pdf`, instead of `data`. */
  from?: string;
  onExport?: (path: string) => void;
  /** The label. Defaults to "Export". */
  children?: ReactNode;
  variant?: ButtonProps['variant'];
  size?: ButtonProps['size'];
}) {
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const save = async () => {
    setBusy(true);
    setOutcome(null);
    try {
      const path =
        from !== undefined
          ? await exportFile({ name, from })
          : await exportFile({ name, data: typeof data === 'function' ? await data() : (data ?? '') });
      if (!path) return;
      setOutcome({ failed: false, text: `Saved ${fileName(path)}`, path });
      onExport?.(path);
    } catch (error) {
      setOutcome({ failed: true, text: messageOf(error) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Told outcome={outcome} onClose={() => setOutcome(null)}>
      <LoadingButton variant={variant} size={size} loading={busy} aria-live="polite" onClick={() => void save()}>
        <DownloadIcon />
        {children}
      </LoadingButton>
    </Told>
  );
}
