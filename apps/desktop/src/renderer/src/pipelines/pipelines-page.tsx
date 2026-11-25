import type { PipelineDetail, PipelineId, PipelineSummary } from '@dashagent/types';
import { useCallback, useEffect, useState } from 'react';
import { ServiceDown } from '@/components/ui/service-down';
import { call, errorMessage, listen, useServiceRunning } from '@/lib/data';
import { DataScope } from '@/lib/data-scope';
import { useHotkey } from '@/lib/use-hotkey';
import { cn } from '@/lib/utils';
import { PipelineList } from './pipeline-list';
import { PipelineView } from './pipeline-view';

/** The Pipelines page: the list, and a pipeline's chat with its action panel (M3 task 6). */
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
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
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

  const add = async () => {
    if (adding) return;
    setAddError(null);
    try {
      const { path } = await call('files.pickFolder', { title: 'Add a pipeline from a folder' });
      if (!path) return;
      setAdding(true);
      const detail = await call('pipelines.add', { path });
      setOpen({ id: detail.id, initial: detail, instant: false });
    } catch (error) {
      setAddError(errorMessage(error));
    } finally {
      setAdding(false);
    }
  };

  useHotkey('n', () => void add(), { enabled: open === null && service.running && pipelines !== null });

  const back = useCallback((instant: boolean) => {
    setListInstant(instant);
    setOpen(null);
  }, []);

  if (!service.running) {
    return <ServiceDown service={service}>Your pipelines run through it. Restart it to see them again.</ServiceDown>;
  }

  if (open) {
    return (
      <PipelineView
        key={open.id}
        pipelineId={open.id}
        summary={pipelines?.find((p) => p.id === open.id) ?? null}
        initial={open.initial}
        instant={open.instant}
        onBack={back}
      />
    );
  }

  return (
    <div className={cn('h-full', !listInstant && 'transition-opacity duration-180 ease-out starting:opacity-0 motion-reduce:duration-120')}>
      <PipelineList
        pipelines={pipelines}
        loadError={loadError}
        adding={adding}
        addError={addError}
        now={now}
        onAdd={() => void add()}
        onOpen={(pipeline, instant) => setOpen({ id: pipeline.id, initial: null, instant })}
        onRetry={load}
      />
    </div>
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
