import {
  Approvals,
  Grid,
  Metric,
  Metrics,
  Page,
  plural,
  Section,
  Skeleton,
  Stages,
  useApprovals,
  useCollection,
  usePipeline,
  WorkflowButton,
} from '@dashagent/dashboard';

/** A collection's row count, and how many rows have one status, without reading every row. */
function useCounts(collection: string, status: string) {
  const all = useCollection(collection, { limit: 1 });
  const some = useCollection(collection, { where: { status }, limit: 1 });
  return { all: all.total, some: some.total };
}

function Figures() {
  const topics = useCounts('topics', 'idea');
  const posts = useCounts('posts', 'published');
  const backlinks = useCounts('backlinks', 'live');
  const rankings = useCollection('rankings', { limit: 1000 });
  const ranks = (rankings.data ?? []).map((row) => row.fields.rank).filter((rank): rank is number => typeof rank === 'number');
  const average = ranks.length > 0 ? ranks.reduce((sum, rank) => sum + rank, 0) / ranks.length : null;
  const figure = (value: number | undefined) => (value === undefined ? '–' : value.toLocaleString());

  return (
    <Metrics>
      <Metric label="Topics" value={figure(topics.all)} hint={topics.some === undefined ? ' ' : `${topics.some.toLocaleString()} not written yet`} />
      <Metric label="Posts published" value={figure(posts.some)} hint={posts.all === undefined ? ' ' : `of ${plural(posts.all, 'post', 'posts')}`} />
      <Metric label="Live backlinks" value={figure(backlinks.some)} hint={backlinks.all === undefined ? ' ' : `of ${plural(backlinks.all, 'page', 'pages')} found`} />
      <Metric
        label="Average rank"
        value={average === null ? '–' : average.toLocaleString(undefined, { maximumFractionDigits: 1 })}
        hint={ranks.length > 0 ? `Across ${plural(ranks.length, 'keyword', 'keywords')}` : 'Check rankings to start'}
      />
    </Metrics>
  );
}

export function Overview() {
  const pipeline = usePipeline().data;
  const waiting = useApprovals().data?.length ?? 0;
  const workflows = pipeline?.workflows.filter((workflow) => workflow.id !== 'default') ?? [];

  return (
    <Page
      title={pipeline ? pipeline.name : <Skeleton className="h-8 w-48" />}
      description="Topics become posts, posts earn backlinks, and rankings show what worked. Publishing and sending wait for your approval in the app."
      actions={
        <WorkflowButton workflow="grow" variant="primary">
          Grow traffic
        </WorkflowButton>
      }
    >
      <Figures />

      {waiting > 0 && (
        <Section title="Waiting for you" count={waiting}>
          <Approvals />
        </Section>
      )}

      <Grid columns="main-aside" gap={8}>
        <Section title="Current run" card>
          <Stages />
        </Section>
        <Section title="Workflows" count={workflows.length}>
          {!pipeline ? (
            <Skeleton className="h-24 w-full" />
          ) : (
            <ul className="divide-y divide-border">
              {workflows.map((workflow) => (
                <li key={workflow.id} className="flex items-center justify-between gap-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-body font-medium text-fg" title={workflow.title}>
                      {workflow.title}
                    </p>
                    {workflow.description && (
                      <p className="line-clamp-2 text-caption text-fg-secondary" title={workflow.description}>
                        {workflow.description}
                      </p>
                    )}
                  </div>
                  <WorkflowButton workflow={workflow.id} size="sm">
                    Run
                  </WorkflowButton>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </Grid>
    </Page>
  );
}
