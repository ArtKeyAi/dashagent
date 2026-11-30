import type { SuiteDetail, RunInfo } from '@dashagent/types';
import { CalendarClock, Plus } from 'lucide-react';
import { useState } from 'react';
import { Button, EmptyState, formatCount, Kbd, Notice, Skeleton } from '@dashagent/ui';
import { useHotkey } from '@/lib/use-hotkey';
import { scheduleRank } from './describe';
import { ScheduleForm, type ScheduleDraft } from './schedule-form';
import { ScheduleRow } from './schedule-list';
import { usePausedAll, useSchedules } from './use-schedules';

/** Rows shown before "Show all", in the Run tab. */
const SHOWN = 3;

/**
 * A suite's schedules in its Run tab (Imported suites): nothing while it has none, so the tab stays calm, then a
 * short list under the run form. "Schedule…" beside Run makes new ones.
 */
export function RunTabSchedules({ suite, runs }: { suite: SuiteDetail; runs: RunInfo[] | null }) {
  const { schedules, error, retry, put, drop } = useSchedules(suite.id);
  const { paused } = usePausedAll();
  const [editing, setEditing] = useState<{ draft: ScheduleDraft; instant: boolean } | null>(null);
  const [all, setAll] = useState(false);

  if (error && !schedules) {
    return (
      <Notice tone="failed" action={<Button size="sm" onClick={retry}>Try again</Button>}>
        Couldn’t load the schedules: {error}
      </Notice>
    );
  }
  if (!schedules || schedules.length === 0) return null;
  // What waits for you first, then the rest in the order they were made.
  const ordered = [...schedules].sort((a, b) => scheduleRank(a) - scheduleRank(b) || a.createdAt - b.createdAt);
  const folded = !all && ordered.length > SHOWN + 1;
  const shown = folded ? ordered.slice(0, SHOWN) : ordered;

  return (
    <section aria-labelledby={`${suite.id}-schedules`} className="min-w-0">
      <h3 id={`${suite.id}-schedules`} className="flex items-baseline gap-2 text-label text-fg">
        Schedules
        <span className="text-caption font-normal text-fg-tertiary tabular-nums">{formatCount(schedules.length)}</span>
        {paused && <span className="text-caption font-normal text-fg-secondary">All paused</span>}
      </h3>
      <ul className="mt-1 divide-y divide-border">
        {shown.map((schedule) => (
          <ScheduleRow
            key={schedule.id}
            schedule={schedule}
            pausedAll={paused === true}
            runs={runs}
            workflows={suite.workflows}
            actions={suite.declares.actions}
            collections={suite.declares.collections}
            onEdit={(s, instant) => setEditing({ draft: { kind: 'edit', schedule: s }, instant })}
            onChanged={put}
            onRemoved={drop}
          />
        ))}
      </ul>
      {folded && (
        <button type="button" onClick={() => setAll(true)} className="mt-1 text-caption text-fg underline underline-offset-2 tabular-nums">
          Show all {formatCount(ordered.length)}
        </button>
      )}
      <ScheduleForm draft={editing?.draft ?? null} instant={editing?.instant} onClose={() => setEditing(null)} onSaved={put} />
    </section>
  );
}

/**
 * A Created suite's schedules, in the 400px side panel: the list, and New schedule (N), which opens the form on
 * the suite's first workflow. The empty state says what a schedule does and offers the same action.
 */
export function SchedulesSheet({ suite, runs }: { suite: SuiteDetail; runs: RunInfo[] | null }) {
  const { schedules, error, retry, put, drop } = useSchedules(suite.id);
  const { paused } = usePausedAll();
  const [form, setForm] = useState<{ draft: ScheduleDraft; instant: boolean } | null>(null);
  const create = (instant: boolean) => setForm({ draft: { kind: 'new', suiteId: suite.id }, instant });
  useHotkey('n', () => create(true), { enabled: form === null });

  const formEl = <ScheduleForm draft={form?.draft ?? null} instant={form?.instant} onClose={() => setForm(null)} onSaved={put} />;

  if (!schedules) {
    return (
      <div className="px-4 pt-4">
        {error ? (
          <Notice tone="failed" action={<Button size="sm" onClick={retry}>Try again</Button>}>
            Couldn’t load the schedules: {error}
          </Notice>
        ) : (
          <div aria-busy aria-label="Loading the schedules" className="flex flex-col gap-4">
            {[0, 1].map((i) => (
              <div key={i} className="flex flex-col gap-1.5">
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-3 w-56" />
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (schedules.length === 0) {
    return (
      <>
        <EmptyState
          icon={CalendarClock}
          title="No schedules yet"
          action={
            <Button variant="primary" onClick={(event) => create(event.detail === 0)}>
              <Plus strokeWidth={1.75} aria-hidden />
              New schedule
              <Kbd variant="inherit" className="ml-1">
                N
              </Kbd>
            </Button>
          }
        >
          Run {suite.name} on a timetable, such as every weekday at 09:00. Schedules fire with the window closed too.
        </EmptyState>
        {formEl}
      </>
    );
  }

  const ordered = [...schedules].sort((a, b) => scheduleRank(a) - scheduleRank(b) || a.createdAt - b.createdAt);
  return (
    <div className="px-4 pb-8">
      <div className="flex min-h-12 items-center justify-between gap-3">
        <p className="text-caption text-fg-tertiary tabular-nums">
          {formatCount(schedules.length)} {schedules.length === 1 ? 'schedule' : 'schedules'}
          {paused && ', all paused'}
        </p>
        <Button size="sm" onClick={(event) => create(event.detail === 0)}>
          <Plus strokeWidth={1.75} aria-hidden />
          New schedule
        </Button>
      </div>
      <ul className="divide-y divide-border border-t border-border">
        {ordered.map((schedule) => (
          <ScheduleRow
            key={schedule.id}
            schedule={schedule}
            pausedAll={paused === true}
            runs={runs}
            workflows={suite.workflows}
            actions={suite.declares.actions}
            collections={suite.declares.collections}
            showWorkflow
            onEdit={(s, instant) => setForm({ draft: { kind: 'edit', schedule: s }, instant })}
            onChanged={put}
            onRemoved={drop}
          />
        ))}
      </ul>
      {formEl}
    </div>
  );
}
