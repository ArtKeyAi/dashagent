import {
  BarChart,
  ClockIcon,
  EmptyState,
  RunButton,
  Feedback,
  Grid,
  History,
  RunFacts,
  isActive,
  Outputs,
  Page,
  Section,
  Stack,
  Stages,
  useRun,
  useRuns,
  type RunId,
  type RunInfo,
} from '@dashagent/dashboard';
import { useMemo, useState } from 'react';

const DAY = 86_400_000;

/** Runs per day over the last two weeks, split by how they ended. */
function perDay(runs: RunInfo[]) {
  const now = Date.now();
  return Array.from({ length: 14 }, (_, index) => {
    const start = new Date(now - (13 - index) * DAY);
    start.setHours(0, 0, 0, 0);
    const day = runs.filter((run) => run.startedAt >= start.getTime() && run.startedAt < start.getTime() + DAY);
    const key = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`;
    return {
      day: key,
      completed: day.filter((run) => run.status === 'completed').length,
      failed: day.filter((run) => run.status === 'failed').length,
      other: day.filter((run) => run.status !== 'completed' && run.status !== 'failed').length,
    };
  });
}

/** One run in full: its steps live, its files, and your feedback once it ended. */
function RunDetails({ runId }: { runId: RunId }) {
  const run = useRun(runId).data;
  return (
    <Stack gap={6}>
      <RunFacts runId={runId} />
      <Stages runId={runId} />
      <Outputs runId={runId} empty={<p className="text-caption text-fg-tertiary">This run left no files.</p>} />
      {run && !isActive(run) && <Feedback runId={runId} />}
    </Stack>
  );
}

export function HistoryPage() {
  // The chart counts two weeks of runs: ask for as many as one call returns.
  const runs = useRuns({ limit: 200 }).data;
  const [selected, setSelected] = useState<RunId | null>(null);
  const shown = selected && runs?.some((run) => run.id === selected) ? selected : (runs?.[0]?.id ?? null);
  const days = useMemo(() => perDay(runs ?? []), [runs]);

  if (runs && runs.length === 0) {
    return (
      <Page title="History">
        <EmptyState icon={ClockIcon} title="No runs yet" action={<RunButton />}>
          Each run, agent task and script shows here with its status, time and cost, so you can go back to it.
        </EmptyState>
      </Page>
    );
  }

  return (
    <Page title="History" description="Every run, agent task and script, with its time, its cost and what you thought of it.">
      {runs && runs.length > 0 && (
        <Section title="Runs per day" description="The last 14 days">
          <BarChart
            data={days}
            x="day"
            series={[
              { key: 'completed', label: 'Completed', tone: 'running' },
              { key: 'failed', label: 'Failed', tone: 'failed' },
              { key: 'other', label: 'Stopped, rejected or undone', tone: 'idle' },
            ]}
            height={160}
            format={(value) => value.toLocaleString()}
            label="Runs per day, last 14 days"
          />
        </Section>
      )}
      <Grid columns="aside-main" gap={8}>
        <Section title="Runs">
          <History selectedId={shown} onSelect={(run) => setSelected(run.id)} />
        </Section>
        {shown && (
          <Section>
            <RunDetails key={shown} runId={shown} />
          </Section>
        )}
      </Grid>
    </Page>
  );
}
