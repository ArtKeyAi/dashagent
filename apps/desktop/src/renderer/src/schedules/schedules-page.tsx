import type { PipelineDetail, PipelineId, PipelineSummary, Schedule } from '@dashagent/types';
import { CalendarClock, Pause, Play, Plus, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  Button,
  EmptyState,
  formatCount,
  Kbd,
  LoadingButton,
  Notice,
  Skeleton,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@dashagent/ui';
import { ServiceDown } from '@/components/ui/service-down';
import { call, errorMessage, listen, useServiceRunning } from '@/lib/data';
import { DataScope } from '@/lib/data-scope';
import { openPipeline } from '@/lib/navigate';
import { useHotkey } from '@/lib/use-hotkey';
import { scheduleRank } from './describe';
import { ScheduleForm, type ScheduleDraft } from './schedule-form';
import { ScheduleRow } from './schedule-list';
import { usePausedAll, useSchedules } from './use-schedules';

/** The Schedules page (M6): every schedule across the pipelines, grouped by pipeline, with Pause all and New schedule (N). */
export function SchedulesPage() {
  return (
    <DataScope>
      <Schedules />
    </DataScope>
  );
}

function Schedules() {
  const service = useServiceRunning();
  const { schedules, error, retry, put, drop } = useSchedules();
  const { paused, setPaused } = usePausedAll();
  const [pausing, setPausing] = useState(false);
  const [pauseError, setPauseError] = useState<string | null>(null);
  const [form, setForm] = useState<{ draft: ScheduleDraft; instant: boolean } | null>(null);
  const pipelines = usePipelines(schedules);
  const create = (instant: boolean) => setForm({ draft: { kind: 'new' }, instant });
  useHotkey('n', () => create(true), { enabled: form === null && service.running });

  const groups = useMemo(() => {
    const byPipeline = new Map<PipelineId, Schedule[]>();
    for (const schedule of schedules ?? []) byPipeline.set(schedule.pipelineId, [...(byPipeline.get(schedule.pipelineId) ?? []), schedule]);
    const name = (id: PipelineId) => pipelines.summaries?.find((p) => p.id === id)?.name ?? '';
    return [...byPipeline.entries()]
      .map(([pipelineId, list]) => ({ pipelineId, name: name(pipelineId), list: list.sort((a, b) => scheduleRank(a) - scheduleRank(b) || a.createdAt - b.createdAt) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [schedules, pipelines.summaries]);

  if (!service.running) {
    return <ServiceDown service={service}>Schedules fire through it. Restart it to see them, and to let them fire again.</ServiceDown>;
  }

  const togglePause = async () => {
    setPausing(true);
    setPauseError(null);
    try {
      const result = await call('schedules.pauseAll', { paused: !paused });
      setPaused(result.paused);
    } catch (cause) {
      setPauseError(errorMessage(cause));
    } finally {
      setPausing(false);
    }
  };

  const formEl = <ScheduleForm draft={form?.draft ?? null} instant={form?.instant} onClose={() => setForm(null)} onSaved={put} />;
  const newButton = (inEmptyState: boolean) => (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="primary" onClick={(event) => create(event.detail === 0)}>
          <Plus strokeWidth={1.75} aria-hidden />
          New schedule
          {inEmptyState && (
            <Kbd variant="inherit" className="ml-1">
              N
            </Kbd>
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom" align={inEmptyState ? 'center' : 'end'} className="flex items-center gap-2">
        Run a workflow on a timetable <Kbd variant="inverse">N</Kbd>
      </TooltipContent>
    </Tooltip>
  );

  if (!schedules) {
    return error ? (
      <EmptyState icon={TriangleAlert} title="Couldn’t load the schedules" action={<Button onClick={retry}>Try again</Button>}>
        {error}
      </EmptyState>
    ) : (
      <div aria-busy aria-label="Loading the schedules" className="px-6 pt-5">
        <Skeleton className="h-4 w-96 max-w-full" />
        <div className="mt-8 flex flex-col gap-5">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex flex-col gap-1.5">
              <Skeleton className="h-4 w-48" />
              <Skeleton className="h-3 w-72 max-w-full" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (schedules.length === 0) {
    return (
      <div className="flex min-h-full items-center justify-center pb-16">
        <EmptyState icon={CalendarClock} title="No schedules yet" action={newButton(true)}>
          A schedule runs one of a pipeline’s workflows on a timetable, such as a rankings check every morning. It fires with the window
          closed too, from the tray. You can also choose Schedule… beside Run in any pipeline.
        </EmptyState>
        {formEl}
      </div>
    );
  }

  return (
    <div className="px-6 pt-5 pb-16">
      <header className="flex min-h-8 flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <p className="max-w-[640px] text-body text-fg-secondary">
          {formatCount(schedules.length)} {schedules.length === 1 ? 'schedule' : 'schedules'} across your pipelines. They fire with the window closed
          too.
        </p>
        <div className="ml-auto flex items-center gap-2">
          <LoadingButton loading={pausing} disabled={paused === null} onClick={() => void togglePause()}>
            {paused ? <Play strokeWidth={1.75} aria-hidden /> : <Pause strokeWidth={1.75} aria-hidden />}
            {paused ? 'Resume all' : 'Pause all'}
          </LoadingButton>
          {newButton(false)}
        </div>
      </header>
      {pauseError && (
        <Notice tone="failed" className="mt-3">
          Couldn’t {paused ? 'resume' : 'pause'} the schedules: {pauseError}
        </Notice>
      )}
      {paused && (
        <Notice icon={Pause} className="mt-4">
          Every schedule is paused. Nothing fires until you resume them; fires missed meanwhile don’t run later.
        </Notice>
      )}

      {groups.map((group) => (
        <section key={group.pipelineId} aria-labelledby={`group-${group.pipelineId}`} className="mt-8">
          <div className="flex min-w-0 items-center justify-between gap-4">
            <h2 id={`group-${group.pipelineId}`} className="min-w-0 truncate text-title-sm text-fg" title={group.name}>
              {group.name || 'A pipeline that was removed'}
            </h2>
            <Button variant="ghost" size="sm" className="shrink-0" onClick={() => openPipeline(group.pipelineId)}>
              Open pipeline
            </Button>
          </div>
          <ul className="mt-2 divide-y divide-border border-y border-border">
            {group.list.map((schedule) => (
              <ScheduleRow
                key={schedule.id}
                schedule={schedule}
                pausedAll={paused === true}
                workflows={pipelines.details.get(schedule.pipelineId)?.workflows ?? null}
                collections={pipelines.details.get(schedule.pipelineId)?.declares.collections}
                showWorkflow
                onEdit={(s, instant) => setForm({ draft: { kind: 'edit', schedule: s }, instant })}
                onChanged={put}
                onRemoved={drop}
              />
            ))}
          </ul>
        </section>
      ))}
      {formEl}
    </div>
  );
}

/** The pipelines' names, and the details of those with schedules (for workflow and collection titles). */
function usePipelines(schedules: Schedule[] | null) {
  const [summaries, setSummaries] = useState<PipelineSummary[] | null>(null);
  const [details, setDetails] = useState(new Map<PipelineId, PipelineDetail>());
  useEffect(() => {
    const load = () => void call('pipelines.list', {}).then(setSummaries, () => {});
    load();
    return listen((event) => {
      if (event.name === 'pipelines.changed') setSummaries(event.payload);
    });
  }, []);
  const ids = [...new Set((schedules ?? []).map((s) => s.pipelineId))].sort().join(',');
  useEffect(() => {
    let live = true;
    for (const id of ids ? ids.split(',') : []) {
      if (details.has(id)) continue;
      call('pipelines.get', { pipelineId: id }).then(
        (detail) => live && setDetails((current) => new Map(current).set(id, detail)),
        () => {},
      );
    }
    return () => {
      live = false;
    };
  }, [ids]);
  return { summaries, details };
}
