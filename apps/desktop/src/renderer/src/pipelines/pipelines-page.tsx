import type { ImportInfo, PipelineDetail, PipelineId, PipelineSummary } from '@dashagent/types';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ServiceDown } from '@/components/ui/service-down';
import { isOpen } from '@/imports/describe';
import { ImportDialog } from '@/imports/import-dialog';
import { ImportFlowProvider, useImportFlowState } from '@/imports/import-flow';
import { ImportRows } from '@/imports/import-rows';
import { ReviewPage } from '@/imports/review-page';
import { useImports } from '@/imports/use-imports';
import { call, errorMessage, listen, useServiceRunning } from '@/lib/data';
import { DataScope } from '@/lib/data-scope';
import { useHotkey } from '@/lib/use-hotkey';
import { cn } from '@dashagent/ui';
import { useWaitingPipelines } from '@/attention/use-attention';
import { donePipelineRequest, usePipelineRequest } from '@/lib/navigate';
import { onImportRequest } from '@/lib/rail';
import { whenLeaving } from '@/lib/leave-guard';
import { PipelineList } from './pipeline-list';
import { PipelineView } from './pipeline-view';

/** The Pipelines page: the list, a pipeline's chat with its action panel (M3 task 6), and imports with their review (M4). */
export function PipelinesPage() {
  return (
    <DataScope>
      <Pipelines />
    </DataScope>
  );
}

type Open = { id: PipelineId; initial: PipelineDetail | null; instant: boolean };

function Pipelines() {
  const service = useServiceRunning();
  const [pipelines, setPipelines] = useState<PipelineSummary[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  // Coming back from a pipeline by clicking fades the list in; from the keyboard it appears at once.
  const [listInstant, setListInstant] = useState(true);
  const imports = useImports();
  const { flow, dialog, setDialogOpen, reviewing, closeReview } = useImportFlowState();
  const now = useMinuteClock();

  useEffect(
    () =>
      listen((event) => {
        if (event.name === 'pipelines.changed') setPipelines(event.payload);
      }),
    [],
  );

  const load = useCallback(() => {
    setLoadError(null);
    call('pipelines.list', {}).then(setPipelines, (error: unknown) => setLoadError(errorMessage(error)));
  }, []);

  useEffect(() => {
    if (service.running) load();
  }, [service.running, load]);

  useHotkey('i', () => flow.open(true), { enabled: open === null && reviewing === null && service.running && pipelines !== null });
  // The sidebar rail's + (shown while a dashboard is open) imports from here too.
  const flowRef = useRef(flow);
  flowRef.current = flow;
  useEffect(() => onImportRequest((instant) => flowRef.current.open(instant)), []);

  // A pipeline asked for from elsewhere (the top bar's waiting list, the Schedules page) opens here.
  const asked = usePipelineRequest();
  // Another pipeline replaces the open one, so an editor's unsaved draft asks first.
  useEffect(() => {
    if (!asked) return;
    donePipelineRequest(asked);
    if (open?.id === asked.pipelineId && !reviewing) return;
    whenLeaving(() => {
      if (reviewing) closeReview();
      setOpen((current) => (current?.id === asked.pipelineId ? current : { id: asked.pipelineId, initial: null, instant: false }));
    });
  }, [asked?.seq]);
  // Any waiting run counts, not only the latest (M6 attention).
  const waiting = useWaitingPipelines();

  const back = useCallback((instant: boolean) => {
    setListInstant(instant);
    setOpen(null);
  }, []);

  // Back from a review returns to where it was opened: the list, or the pipeline an update came from.
  const leaveReview = useCallback(
    (instant: boolean) => {
      setListInstant(instant);
      closeReview();
    },
    [closeReview],
  );

  const accepted = useCallback(
    (detail: PipelineDetail) => {
      closeReview();
      setOpen({ id: detail.id, initial: detail, instant: false });
    },
    [closeReview],
  );

  const openImport = (info: ImportInfo, instant: boolean) => (info.status === 'ready' ? flow.review(info.id) : flow.follow(info, instant));

  if (!service.running) {
    return <ServiceDown service={service}>Your pipelines run through it. Restart it to see them again.</ServiceDown>;
  }

  const openImports = (imports ?? []).filter((info) => isOpen(info.status));
  const page = reviewing ? (
    <ReviewPage key={reviewing} importId={reviewing} onBack={leaveReview} onAccepted={accepted} />
  ) : open ? (
    <PipelineView
      key={open.id}
      pipelineId={open.id}
      summary={pipelines?.find((p) => p.id === open.id) ?? null}
      initial={open.initial}
      instant={open.instant}
      onBack={back}
    />
  ) : (
    <div className={cn('h-full', !listInstant && 'transition-opacity duration-180 ease-out starting:opacity-0 motion-reduce:duration-120')}>
      <PipelineList
        pipelines={pipelines}
        waiting={waiting}
        loadError={loadError}
        imports={openImports.length > 0 ? <ImportRows imports={openImports} pipelines={pipelines} now={now} onOpen={openImport} /> : null}
        now={now}
        onImport={(instant) => flow.open(instant)}
        onOpen={(pipeline, instant) => setOpen({ id: pipeline.id, initial: null, instant })}
        onRetry={load}
      />
    </div>
  );

  return (
    <ImportFlowProvider value={flow}>
      {page}
      <ImportDialog state={dialog} onOpenChange={setDialogOpen} onReady={(info) => flow.review(info.id)} />
    </ImportFlowProvider>
  );
}

/** The current time, refreshed every 30 seconds, for "Ran 5 minutes ago". */
function useMinuteClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}
