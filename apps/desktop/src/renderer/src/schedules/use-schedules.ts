import type { DeclaredCollection, PipelineId, RecordLink, Schedule } from '@dashagent/types';
import { useCallback, useEffect, useState } from 'react';
import { call, errorMessage, listen } from '@/lib/data';
import { leadField, recordValue } from '@/pipelines/describe';

/**
 * One pipeline's schedules, or every pipeline's when `pipelineId` is left out, kept current by `schedules.changed`.
 * The list is read again just after the soonest fire, so "Next …" never shows a time that has passed.
 */
export function useSchedules(pipelineId?: PipelineId) {
  const [schedules, setSchedules] = useState<Schedule[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let live = true;
    const load = () =>
      call('schedules.list', pipelineId ? { pipelineId } : {}).then(
        (list) => {
          if (!live) return;
          setSchedules(list);
          setError(null);
        },
        (cause: unknown) => live && setError(errorMessage(cause)),
      );
    const stop = listen((event) => {
      if (event.name !== 'schedules.changed') return;
      if (!pipelineId || event.payload.pipelineId === null || event.payload.pipelineId === pipelineId) void load();
    });
    void load();
    return () => {
      live = false;
      stop();
    };
  }, [pipelineId, version]);

  // Read again just after the soonest fire (at most a day ahead; timers don't take longer delays reliably).
  const soonest = schedules?.reduce<number | null>((min, s) => (s.nextFireAt !== null && (min === null || s.nextFireAt < min) ? s.nextFireAt : min), null) ?? null;
  useEffect(() => {
    if (soonest === null) return;
    const wait = Math.min(Math.max(soonest - Date.now() + 2000, 1000), 86_400_000);
    const timer = setTimeout(() => setVersion((n) => n + 1), wait);
    return () => clearTimeout(timer);
  }, [soonest]);

  const retry = useCallback(() => setVersion((n) => n + 1), []);
  /** Puts a schedule a call returned in place at once, before its event arrives. */
  const put = useCallback((schedule: Schedule) => {
    setSchedules((current) => {
      const list = current ?? [];
      return list.some((s) => s.id === schedule.id) ? list.map((s) => (s.id === schedule.id ? schedule : s)) : [...list, schedule];
    });
  }, []);
  const drop = useCallback((scheduleId: string) => setSchedules((current) => current?.filter((s) => s.id !== scheduleId) ?? current), []);

  return { schedules, error, retry, put, drop };
}

/**
 * The data row a schedule runs with, as its collection's title and the row's name. A keyed collection's id is the key's
 * value, so it names the row; otherwise the row is read once for its lead field (the id stays until then, or if it's gone).
 */
export function useRowLabel(
  pipelineId: PipelineId,
  record: RecordLink | null,
  collections: DeclaredCollection[] | null | undefined,
): { collection: string; name: string } | null {
  const spec = record ? collections?.find((c) => c.name === record.collection) : undefined;
  const lead = spec && spec.key === null ? leadField(spec) : undefined;
  const [name, setName] = useState<string | null>(null);
  useEffect(() => {
    setName(null);
    if (!record || !lead) return;
    let live = true;
    call('records.get', { pipelineId, collection: record.collection, id: record.id }).then(
      (row) => live && setName(recordValue(row.fields[lead.id])),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [pipelineId, record?.collection, record?.id, lead?.id]);
  if (!record) return null;
  return { collection: spec?.title ?? record.collection, name: name ?? record.id };
}

/** Whether every schedule is paused (`schedules.pauseAll`), kept current by `schedules.changed`. */
export function usePausedAll() {
  const [paused, setPaused] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => call('schedules.paused', {}).then((result) => live && setPaused(result.paused), () => {});
    const stop = listen((event) => {
      if (event.name === 'schedules.changed' && event.payload.pipelineId === null) void load();
    });
    void load();
    return () => {
      live = false;
      stop();
    };
  }, []);
  return { paused, setPaused };
}
