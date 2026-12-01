import type { SuiteDetail, SuiteSource } from '@dashagent/types';
import { RefreshCw, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle, AlertDialogTrigger, Button, formatAgo, LoadingButton, Notice, Switch, useInstant } from '@dashagent/ui';
import { sourceKindLabel } from '@/imports/describe';
import { useImportFlow } from '@/imports/import-flow';
import { call, errorMessage } from '@/lib/data';
import { useDevMode } from './dev-mode';

/**
 * Where an imported suite came from (Settings tab): kind, place, commit and dates. "Update from source" runs the
 * import again and shows its progress and a review with the merge; "Undo update" reverts the latest one.
 */
export function SourceSection({
  suite,
  source,
  running,
  onSuite,
}: {
  suite: SuiteDetail;
  source: SuiteSource;
  running: boolean;
  onSuite: (suite: SuiteDetail) => void;
}) {
  const flow = useImportFlow();
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [undone, setUndone] = useState(false);
  const short = source.label.replace(/^https?:\/\//, '');
  const dates = [
    source.importedAt > 0 ? `Imported ${formatAgo(source.importedAt)}` : null,
    source.updatedAt ? `updated ${formatAgo(source.updatedAt)}` : null,
  ].filter(Boolean);

  const update = async (fromKeyboard: boolean) => {
    setUpdating(true);
    setError(null);
    setUndone(false);
    try {
      flow.follow(await call('imports.update', { suiteId: suite.id }), fromKeyboard);
    } catch (cause) {
      setError(`Couldn’t start the update: ${errorMessage(cause)}`);
    } finally {
      setUpdating(false);
    }
  };

  return (
    <section aria-labelledby="suite-source" className="min-w-0">
      <h3 id="suite-source" className="mb-2 text-label text-fg">
        Source
      </h3>
      <p className="text-body text-fg">{sourceKindLabel(source.kind)}</p>
      <p className="font-mono text-caption text-fg-secondary [overflow-wrap:anywhere] select-text" title={source.label}>
        {short}
      </p>
      {(source.ref || source.plugin) && (
        <p className="mt-0.5 text-caption text-fg-tertiary [overflow-wrap:anywhere]">
          {source.plugin && (
            <>
              Plugin <span className="font-mono">{source.plugin}</span>
            </>
          )}
          {source.plugin && source.ref && ' · '}
          {source.ref && (
            <>
              Commit <span className="font-mono">{source.ref.slice(0, 12)}</span>
            </>
          )}
        </p>
      )}
      {dates.length > 0 && <p className="mt-0.5 text-caption text-fg-tertiary">{dates.join(', ')}</p>}

      <div className="mt-3 flex flex-wrap gap-2">
        <LoadingButton size="sm" loading={updating} disabled={running} onClick={(event) => void update(event.detail === 0)}>
          <RefreshCw strokeWidth={1.75} aria-hidden />
          Update from source
        </LoadingButton>
        {source.canUndoUpdate && (
          <UndoUpdate
            suite={suite}
            disabled={running}
            onUndone={(detail) => {
              onSuite(detail);
              setUndone(true);
            }}
          />
        )}
      </div>
      <p className="mt-2 text-caption text-fg-tertiary" aria-live="polite">
        {running
          ? 'A run is going. Update once it ends.'
          : undone
            ? 'The update was undone. The suite is back to how it was before.'
            : 'You review what changed before it applies. Your own edits stay.'}
      </p>
      {error && (
        <Notice tone="failed" className="mt-2">
          {error}
        </Notice>
      )}
      <DeveloperMode suiteId={suite.id} />
    </section>
  );
}

/**
 * M8b: developer mode, for a suite imported from a folder on this computer: each save in that folder is pulled in and
 * the dashboard reloads. Nothing shows for any other source.
 */
function DeveloperMode({ suiteId }: { suiteId: SuiteDetail['id'] }) {
  const { status, busy, error, set } = useDevMode(suiteId);
  if (!status?.available) return null;
  return (
    <div className="mt-5" aria-busy={busy || undefined}>
      <div className="flex items-start justify-between gap-4">
        <label htmlFor="suite-dev-mode" className="text-label text-fg">
          Developer mode
        </label>
        <span className="flex shrink-0 items-center gap-2">
          <span className="w-6 text-right text-caption text-fg-secondary" aria-hidden>
            {status.on ? 'On' : 'Off'}
          </span>
          <Switch id="suite-dev-mode" className="mt-0.5" checked={status.on} disabled={busy} onCheckedChange={(on) => void set(on)} />
        </span>
      </div>
      <p className="mt-1.5 text-caption text-fg-tertiary [overflow-wrap:anywhere]">
        Pulls in each save in <span className="font-mono">{status.folder}</span> and reloads the dashboard. A save that changes gates, keys,
        domains, actions or MCP servers waits in the review for your click.
      </p>
      {status.on && status.logPath && (
        <p className="mt-1 truncate font-mono text-caption text-fg-tertiary select-text" title={status.logPath}>
          {status.logPath}
        </p>
      )}
      {error && (
        <Notice tone="failed" className="mt-2">
          Couldn’t {status.on ? 'turn it off' : 'turn it on'}: {error}
        </Notice>
      )}
    </div>
  );
}

function UndoUpdate({ suite, disabled, onUndone }: { suite: SuiteDetail; disabled: boolean; onUndone: (detail: SuiteDetail) => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const instant = useInstant();
  const when = suite.source?.updatedAt ? ` from ${formatAgo(suite.source.updatedAt)}` : '';

  const undo = async () => {
    setBusy(true);
    setError(null);
    try {
      const detail = await call('suites.undoUpdate', { suiteId: suite.id });
      setOpen(false);
      onUndone(detail);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setError(null);
      }}
    >
      <AlertDialogTrigger asChild>
        <Button size="sm" disabled={disabled} {...instant.trigger}>
          <Undo2 strokeWidth={1.75} aria-hidden />
          Undo update
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent instant={instant.instant} onEscapeKeyDown={() => instant.setInstant(true)}>
        <AlertDialogTitle>Undo the update{when}?</AlertDialogTitle>
        <AlertDialogDescription>
          {suite.name} goes back to how it was before the update. You can update from source again later.
        </AlertDialogDescription>
        {error && (
          <Notice tone="failed" className="mt-3">
            Couldn’t undo it: {error}
          </Notice>
        )}
        <div className="mt-6 flex justify-end gap-2">
          <AlertDialogCancel asChild>
            <Button>Cancel</Button>
          </AlertDialogCancel>
          <AlertDialogAction asChild>
            <LoadingButton
              loading={busy}
              onClick={(event) => {
                event.preventDefault();
                void undo();
              }}
            >
              <Undo2 strokeWidth={1.75} aria-hidden />
              Undo update
            </LoadingButton>
          </AlertDialogAction>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
