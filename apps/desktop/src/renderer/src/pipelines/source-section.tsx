import type { PipelineDetail, PipelineSource } from '@dashagent/types';
import { RefreshCw, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/dialog';
import { Notice } from '@/components/ui/notice';
import { LoadingButton } from '@/components/ui/spinner';
import { sourceKindLabel } from '@/imports/describe';
import { useImportFlow } from '@/imports/import-flow';
import { call, errorMessage } from '@/lib/data';
import { formatAgo } from '@/lib/intl';
import { useInstant } from '@/lib/use-instant';

/**
 * Where an imported pipeline came from (Settings tab): kind, place, commit and dates. "Update from source" runs the
 * import again and shows its progress and a review with the merge; "Undo update" reverts the latest one.
 */
export function SourceSection({
  pipeline,
  source,
  running,
  onPipeline,
}: {
  pipeline: PipelineDetail;
  source: PipelineSource;
  running: boolean;
  onPipeline: (pipeline: PipelineDetail) => void;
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
      flow.follow(await call('imports.update', { pipelineId: pipeline.id }), fromKeyboard);
    } catch (cause) {
      setError(`Couldn’t start the update: ${errorMessage(cause)}`);
    } finally {
      setUpdating(false);
    }
  };

  return (
    <section aria-labelledby="pipeline-source" className="min-w-0">
      <h3 id="pipeline-source" className="mb-2 text-label text-fg">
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
            pipeline={pipeline}
            disabled={running}
            onUndone={(detail) => {
              onPipeline(detail);
              setUndone(true);
            }}
          />
        )}
      </div>
      <p className="mt-2 text-caption text-fg-tertiary" aria-live="polite">
        {running
          ? 'A run is going. Update once it ends.'
          : undone
            ? 'The update was undone. The pipeline is back to how it was before.'
            : 'You review what changed before it applies. Your own edits stay.'}
      </p>
      {error && (
        <Notice tone="failed" className="mt-2">
          {error}
        </Notice>
      )}
    </section>
  );
}

function UndoUpdate({ pipeline, disabled, onUndone }: { pipeline: PipelineDetail; disabled: boolean; onUndone: (detail: PipelineDetail) => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const instant = useInstant();
  const when = pipeline.source?.updatedAt ? ` from ${formatAgo(pipeline.source.updatedAt)}` : '';

  const undo = async () => {
    setBusy(true);
    setError(null);
    try {
      const detail = await call('pipelines.undoUpdate', { pipelineId: pipeline.id });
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
          {pipeline.name} goes back to how it was before the update. You can update from source again later.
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
