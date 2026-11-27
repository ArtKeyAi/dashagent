import {
  LineChart,
  Notice,
  Page,
  RecordHistory,
  Section,
  seriesFromHistory,
  Sheet,
  Table,
  useCollection,
  useRecordHistory,
  WorkflowButton,
  type HistoryPoint,
} from '@dashagent/dashboard';
import { useMemo, useState } from 'react';

interface Keyword {
  id: string;
  keyword: string;
  rank: number | null;
  /** Places gained since the first check: positive is better (a lower rank). */
  change: number | null;
  day: number | null;
  points: HistoryPoint[];
}

const ranksOf = (points: HistoryPoint[]) => points.map((point) => point.value).filter((rank): rank is number => rank !== null);

/** A rank's move since the first check, in words a reader scans: "Up 3", "Down 2", "Unchanged". */
function Change({ change }: { change: number | null }) {
  if (change === null) return <span className="text-fg-tertiary">–</span>;
  if (change === 0) return <span className="text-fg-secondary">Unchanged</span>;
  return <span className="whitespace-nowrap tabular-nums">{change > 0 ? `Up ${change}` : `Down ${-change}`}</span>;
}

const dayText = (keyword: Keyword) => (keyword.rank === null ? 'Not ranked yet' : `Rank ${keyword.rank}${keyword.day === null ? '' : ` on day ${keyword.day}`}`);

/**
 * Where each keyword ranks, from the rankings collection and its history (one point per check). Check day N runs the
 * `track-rankings` script for the next day. A keyword opens in a sheet with its rank over the days.
 */
export function Rankings() {
  const history = useRecordHistory('rankings');
  const current = useCollection('rankings', { limit: 1000 });
  const [open, setOpen] = useState(false);
  // The keyword shown stays while the sheet slides out.
  const [shownId, setShownId] = useState<string | null>(null);

  const keywords = useMemo<Keyword[]>(() => {
    const points = seriesFromHistory(history.data ?? [], 'rank');
    return (current.data ?? []).map((row) => {
      const own = points.filter((point) => point.id === row.id);
      const ranks = ranksOf(own);
      const rank = typeof row.fields.rank === 'number' ? row.fields.rank : null;
      return {
        id: row.id,
        keyword: typeof row.fields.keyword === 'string' && row.fields.keyword ? row.fields.keyword : row.id,
        rank,
        change: rank !== null && ranks.length > 1 ? ranks[0]! - rank : null,
        day: typeof row.fields.day === 'number' ? row.fields.day : null,
        points: own,
      };
    });
  }, [history.data, current.data]);
  const days = keywords.map((item) => item.day).filter((day): day is number => day !== null);
  const nextDay = days.length > 0 ? Math.max(...days) + 1 : 1;
  const error = history.error ?? current.error;
  const shown = keywords.find((item) => item.id === shownId) ?? null;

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
      {error ? (
        <Notice tone="failed">Couldn't read the rankings: {error}</Notice>
      ) : (
        <Table<Keyword>
          rows={history.data && current.data ? keywords : undefined}
          loading={!history.data || !current.data}
          rowKey={(item) => item.id}
          caption="Rankings"
          initialSort={{ key: 'rank', direction: 'asc' }}
          selectedKey={open ? shownId : null}
          onRowClick={(item) => {
            setShownId(item.id);
            setOpen(true);
          }}
          empty={`No rankings yet. Check day ${nextDay} reads the day’s search results and records each keyword’s rank.`}
          columns={[
            { key: 'keyword', title: 'Keyword', value: (item) => item.keyword, render: (item) => <span className="[overflow-wrap:anywhere]">{item.keyword}</span> },
            {
              key: 'rank',
              title: 'Rank',
              numeric: true,
              width: '96px',
              value: (item) => item.rank ?? Number.MAX_SAFE_INTEGER,
              render: (item) => (item.rank === null ? <span className="text-fg-tertiary">–</span> : item.rank.toLocaleString()),
            },
            { key: 'change', title: 'Since the first check', width: '184px', value: (item) => item.change ?? 0, render: (item) => <Change change={item.change} /> },
            {
              key: 'day',
              title: 'Checked',
              width: '112px',
              value: (item) => item.day ?? 0,
              render: (item) => <span className="text-fg-secondary tabular-nums">{item.day === null ? '–' : `Day ${item.day}`}</span>,
            },
          ]}
        />
      )}
      <Sheet open={open && shown !== null} onOpenChange={setOpen} title={shown?.keyword ?? ''} description={shown ? dayText(shown) : undefined}>
        {shown && (
          <div className="flex min-w-0 flex-col gap-8">
            <LineChart
              data={shown.points}
              x="day"
              series={[{ key: 'value', label: 'Rank' }]}
              formatX={(day) => `Day ${String(day)}`}
              height={200}
              label={`Rank of “${shown.keyword}” by day`}
              empty="Not checked yet."
            />
            <Section title="Checks">
              <RecordHistory collection="rankings" id={shown.id} />
            </Section>
          </div>
        )}
      </Sheet>
    </Page>
  );
}
