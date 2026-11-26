import {
  Grid,
  LineChart,
  Notice,
  Page,
  Section,
  seriesFromHistory,
  Skeleton,
  useCollection,
  useRecordHistory,
  WorkflowButton,
  type HistoryPoint,
} from '@dashagent/dashboard';
import { Waiting } from '../components/Waiting';

/** How a keyword moved between its first and its latest check. Lower ranks are better. */
function movement(points: HistoryPoint[]): string {
  const ranks = points.map((point) => point.value).filter((rank): rank is number => rank !== null);
  const latest = ranks.at(-1);
  if (latest === undefined) return 'Not ranked yet';
  if (ranks.length < 2) return `Rank ${latest}`;
  const change = ranks[0]! - latest;
  return change === 0 ? `Rank ${latest}, unchanged` : `Rank ${latest}, ${change > 0 ? 'up' : 'down'} ${Math.abs(change)} since the first check`;
}

/**
 * Each keyword's rank over the days checked, from the rankings collection's history: one chart per keyword, a point
 * per check. Check rankings runs the `track-rankings` script for the next day; in Manual its script card shows here.
 */
export function Rankings() {
  const history = useRecordHistory('rankings');
  const current = useCollection('rankings', { limit: 1000 });
  const points = seriesFromHistory(history.data ?? [], 'rank');
  const keywords = (current.data ?? []).map((row) => row.id).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const days = (current.data ?? []).map((row) => row.fields.day).filter((day): day is number => typeof day === 'number');
  const nextDay = days.length > 0 ? Math.max(...days) + 1 : 1;

  return (
    <Page
      title="Rankings"
      description="Where each keyword ranks in search, day by day. A lower rank is better."
      actions={
        <WorkflowButton workflow="track-rankings" inputs={{ day: nextDay }} variant="primary">
          Check day {nextDay}
        </WorkflowButton>
      }
    >
      <Waiting />
      {history.error || current.error ? (
        <Notice tone="failed">{history.error ?? current.error}</Notice>
      ) : !history.data || !current.data ? (
        <Grid columns={2} gap={8}>
          <Skeleton className="h-48 w-full" />
          <Skeleton className="h-48 w-full" />
        </Grid>
      ) : keywords.length === 0 ? (
        <p className="text-body text-fg-secondary">No rankings yet. Check day 1 reads the day’s search results and records each keyword’s rank.</p>
      ) : (
        <Grid columns={2} gap={8}>
          {keywords.map((keyword) => {
            const line = points.filter((point) => point.id === keyword);
            return (
              <Section key={keyword} title={<span className="line-clamp-2">{keyword}</span>} description={movement(line)}>
                <LineChart
                  data={line}
                  x="day"
                  series={[{ key: 'value', label: 'Rank' }]}
                  formatX={(day) => `Day ${String(day)}`}
                  height={180}
                  label={`Rank of “${keyword}” by day`}
                  empty="Not ranked yet."
                />
              </Section>
            );
          })}
        </Grid>
      )}
    </Page>
  );
}
