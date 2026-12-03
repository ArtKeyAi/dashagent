import type { ImportedFile } from '@halfdesk/types';
import { Button, cn, LoadingButton, type ButtonProps } from '@halfdesk/ui';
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

/** A line under a button: what happened, or why it didn't. */
function Said({ failed, children }: { failed?: boolean; children: ReactNode }) {
  return (
    <span role="status" className="appear flex max-w-full min-w-0 items-center gap-1.5 text-caption text-fg-secondary">
      {failed && <StatusMark mark={{ tone: 'failed', label: 'Failed' }} />}
      <span className={cn('min-w-0 [overflow-wrap:anywhere]', failed && 'text-fg')}>{children}</span>
    </span>
  );
}

/**
 * Imports files into the suite's `inbox/`: a click opens the app's Open dialog, and files dropped on the button go
 * the same way. `onImport` gets what landed (each file's `path`, original `name`, `size` and `type`), for example to
 * run an action on it. Cancelling does nothing.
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
  const [said, setSaid] = useState<{ failed: boolean; text: string } | null>(null);

  const take = async (bring: () => Promise<ImportedFile[]>) => {
    setBusy(true);
    setSaid(null);
    try {
      const files = await bring();
      if (files.length === 0) return;
      setSaid({ failed: false, text: `Added ${count(files, files[0]!.name)} to the inbox.` });
      await onImport?.(files);
    } catch (error) {
      setSaid({ failed: true, text: messageOf(error) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="flex min-w-0 flex-col items-start gap-1.5"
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
      {said && <Said failed={said.failed}>{said.text}</Said>}
    </div>
  );
}

type Data = string | ArrayBuffer | ArrayBufferView;

/**
 * Saves a file to the user's computer through the app's Save dialog, with `name` suggested. Give `data` (text or
 * bytes, or a function that makes them at the click, such as a CSV of the rows on screen) or `from` (a file of the
 * suite folder). Once saved, it says where, with Open and Show in folder.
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
  const [saved, setSaved] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  const save = async () => {
    setBusy(true);
    setFailed(null);
    try {
      const path =
        from !== undefined
          ? await exportFile({ name, from })
          : await exportFile({ name, data: typeof data === 'function' ? await data() : (data ?? '') });
      if (!path) return;
      setSaved(path);
      onExport?.(path);
    } catch (error) {
      setFailed(messageOf(error));
    } finally {
      setBusy(false);
    }
  };
  const act = (action: (options: { path: string }) => Promise<void>) => {
    if (saved) action({ path: saved }).catch((error: unknown) => setFailed(messageOf(error)));
  };

  return (
    <div className="flex min-w-0 flex-col items-start gap-1.5">
      <LoadingButton variant={variant} size={size} loading={busy} aria-live="polite" onClick={() => void save()}>
        <DownloadIcon />
        {children}
      </LoadingButton>
      {failed ? (
        <Said failed>{failed}</Said>
      ) : (
        saved && (
          <span role="status" className="appear flex max-w-full min-w-0 flex-wrap items-center gap-x-1 text-caption text-fg-secondary">
            <span className="min-w-0 truncate" title={saved}>
              Saved {fileName(saved)}
            </span>
            <Button variant="ghost" size="sm" className="h-6 text-caption" onClick={() => act(openExported)}>
              Open
            </Button>
            <Button variant="ghost" size="sm" className="h-6 text-caption" onClick={() => act(revealExported)}>
              Show in folder
            </Button>
          </span>
        )
      )}
    </div>
  );
}
