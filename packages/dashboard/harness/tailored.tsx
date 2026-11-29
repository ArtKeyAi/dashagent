import {
  formatAgo,
  Grid,
  LineChart,
  LinkIcon,
  Metric,
  Metrics,
  Page,
  Pages,
  ActionButton,
  Parameters,
  RecordTable,
  Schedules,
  Section,
  SettingsIcon,
  Sparkline,
  TableIcon,
  StatusDot,
  Table,
  TaskButton,
  useApprovals,
  useJsonFile,
  useSuite,
  type PageEntry,
} from '@dashagent/dashboard';

/**
 * What a tailored dashboard looks like: a page the agent added for this suite first (Backlinks over time, reading
 * plain data files, `data/<name>.json` with `id` and `updatedAt`, into figures, a chart and a table, with buttons that
 * run an action and hand a task to the agent), then a page per collection and the settings.
 */

interface DayRecord {
  id: string;
  updatedAt: string;
  date: string;
  backlinks: number;
  lost: number;
}

interface Source {
  id: string;
  updatedAt: string;
  domain: string;
  url: string;
  authority: number;
  status: 'live' | 'lost';
}

function Backlinks() {
  const days = useJsonFile<DayRecord[]>('data/backlinks.json');
  const sources = useJsonFile<Source[]>('data/backlink-sources.json');
  const latest = days.data?.at(-1);
  const weekAgo = days.data?.at(-8);
  const lost = (sources.data ?? []).filter((source) => source.status === 'lost').length;

  return (
    <Page
      title="Backlinks"
      description="Links to the blog, checked by scripts/check-backlinks.py. Run it after each post."
      actions={
        <>
          <TaskButton title="Pitch three local sites" prompt="Find three local sites that link to competitors but not to us, and add them to data/outreach.json." />
          <ActionButton name="check-backlinks">Check backlinks</ActionButton>
        </>
      }
    >
      <Metrics>
        <Metric
          label="Backlinks"
          value={latest ? latest.backlinks.toLocaleString() : '–'}
          hint={latest && weekAgo ? `${latest.backlinks - weekAgo.backlinks >= 0 ? '+' : ''}${(latest.backlinks - weekAgo.backlinks).toLocaleString()} this week` : 'No checks yet'}
          trend={<Sparkline values={(days.data ?? []).slice(-14).map((day) => day.backlinks)} label="Backlinks, last 14 checks" />}
        />
        <Metric label="Linking sites" value={(sources.data?.length ?? 0).toLocaleString()} hint={`${lost.toLocaleString()} lost`} />
        <Metric label="Last check" value={latest ? formatAgo(Date.parse(latest.updatedAt)) : '–'} hint="scripts/check-backlinks.py" />
      </Metrics>
      <Section title="Backlinks over time">
        <LineChart
          data={days.data}
          x="date"
          series={[{ key: 'backlinks', label: 'Backlinks' }]}
          label="Backlinks per day"
          empty="Run Check backlinks to start tracking."
        />
      </Section>
      <Grid columns={1}>
        <Section title="Linking sites" count={sources.data?.length}>
          <Table<Source>
            rows={sources.data}
            loading={sources.loading}
            rowKey={(source) => source.id}
            caption="Linking sites"
            initialSort={{ key: 'authority', direction: 'desc' }}
            empty="No linking sites yet. Check backlinks to find them."
            columns={[
              { key: 'domain', title: 'Site' },
              { key: 'url', title: 'Page', render: (source) => <span className="font-mono text-caption text-fg-secondary">{source.url}</span> },
              { key: 'authority', title: 'Authority', numeric: true, width: '110px' },
              {
                key: 'status',
                title: 'Status',
                width: '96px',
                render: (source) => (
                  <span className="inline-flex items-center gap-2">
                    <StatusDot tone={source.status === 'lost' ? 'failed' : 'running'} />
                    {source.status === 'lost' ? 'Lost' : 'Live'}
                  </span>
                ),
              },
            ]}
          />
        </Section>
      </Grid>
    </Page>
  );
}

export function TailoredApp() {
  const suite = useSuite().data;
  const waiting = (useApprovals().data?.length ?? 0) > 0;
  const collections: PageEntry[] = (suite?.collections ?? [])
    .filter((collection) => collection.name !== 'outcomes')
    .map((collection) => ({
      id: `collection-${collection.name}`,
      title: collection.title,
      icon: <TableIcon />,
      content: (
        <Page title={collection.title}>
          <RecordTable collection={collection.name} search details="sheet" />
        </Page>
      ),
    }));
  return (
    <Pages
      layout="sidebar"
      header={{ title: suite?.name ?? '' }}
      pages={[
        { id: 'links', title: 'Backlinks over time', icon: <LinkIcon />, content: <Backlinks />, badge: waiting ? <StatusDot tone="waiting" /> : undefined },
        ...collections,
        {
          id: 'settings',
          title: 'Settings',
          icon: <SettingsIcon />,
          group: 'secondary',
          content: (
            <Page title="Settings">
              <Parameters />
              <Schedules />
            </Page>
          ),
        },
      ]}
    />
  );
}
