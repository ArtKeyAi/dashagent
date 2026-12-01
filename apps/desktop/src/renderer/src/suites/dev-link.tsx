import { SquareTerminal } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle, Button, LoadingButton, Notice } from '@dashagent/ui';
import { call, errorMessage, listen, useDataMode } from '@/lib/data';
import { openAppPage, openSuite } from '@/lib/navigate';
import { requestImportFollow } from '@/lib/rail';

/**
 * M8b: a `dashagent://dev?folder=` link (from `dashagent open`) only asks. On Confirm, the orchestrator turns developer
 * mode on for the installed suite imported from that folder, or imports it through the review first (developer mode
 * goes on once it's accepted). Cancel, Escape or another link leave everything as it was.
 */
export function DevLinkConfirm() {
  const [folder, setFolder] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dataMode = useDataMode();

  useEffect(
    () =>
      listen((event) => {
        if (event.name !== 'dev.open') return;
        setFolder(event.payload.folder);
        setError(null);
      }),
    [dataMode],
  );

  const confirm = async () => {
    if (!folder) return;
    setBusy(true);
    setError(null);
    try {
      const opened = await call('dev.openFolder', { folder });
      setFolder(null);
      if (opened.import) {
        requestImportFollow(opened.import);
        openAppPage('suites');
      } else if (opened.suiteId) {
        openSuite(opened.suiteId);
      }
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  // A project's suite is its `suite/` folder: the project's own name says more.
  const parts = folder?.split(/[\\/]/).filter(Boolean) ?? [];
  const name = (parts.at(-1) === 'suite' && parts.length > 1 ? parts.at(-2) : parts.at(-1)) ?? '';
  return (
    <AlertDialog
      open={folder !== null}
      onOpenChange={(open) => {
        if (!open && !busy) setFolder(null);
      }}
    >
      <AlertDialogContent>
        <AlertDialogTitle>Open “{name}” in developer mode?</AlertDialogTitle>
        <AlertDialogDescription asChild>
          <div className="flex flex-col gap-2">
            <p className="max-h-24 overflow-y-auto font-mono text-caption text-fg-secondary select-text [overflow-wrap:anywhere]">{folder}</p>
            <p>
              Dashagent watches this folder and pulls in each save, and the dashboard reloads. The first time, the suite is imported through
              the review. A save that changes gates, keys, domains, actions or MCP servers waits for your click.
            </p>
          </div>
        </AlertDialogDescription>
        {error && (
          <Notice tone="failed" className="mt-3">
            Couldn’t open it: {error}
          </Notice>
        )}
        <div className="mt-6 flex justify-end gap-2">
          <AlertDialogCancel asChild>
            <Button disabled={busy}>Cancel</Button>
          </AlertDialogCancel>
          <LoadingButton variant="primary" loading={busy} onClick={() => void confirm()}>
            <SquareTerminal strokeWidth={1.75} aria-hidden />
            Open in developer mode
          </LoadingButton>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
