import {
  formatAgo,
  Grid,
  LineChart,
  Metric,
  Metrics,
  Notice,
  Page,
  plural,
  ProposeScheduleButton,
  Schedules,
  Section,
  seriesFromHistory,
  Skeleton,
  useCollection,
  useRecordHistory,
  useSchedules,
  WorkflowButton,
  type HistoryPoint,
} from '@dashagent/dashboard';
import { Waiting } from '../components/Waiting';

/** A post's latest count and how it moved since the check before. */
function movement(points: HistoryPoint[]): string {
  const counts = points.map((point) => point.value).filter((value): value is number => value !== null);
  const latest = counts.at(-1);
  if (latest === undefined) return 'Not checked yet';
  const before = counts.at(-2);
  if (before === undefined) return `${plural(latest, 'view', 'views')} at the first check`;
  const change = latest - before;
  return `${plural(latest, 'view', 'views')}, ${change >= 0 ? '+' : '−'}${Math.abs(change).toLocaleString()} since the check before`;
}

/**
 * Views per post over time (M6, a measured outcome): `check-views` reads each published post's views from the blog's
 * stats and records them on the post, so the posts collection's history holds every count. One chart per post. A
 * schedule keeps it fresh: the page proposes "every day", and you turn it on in the app.
 */
export function Views() {
  const history = useRecordHistory('posts', { field: 'views' });
  const published = useCollection('posts', { where: { status: 'published' }, limit: 1000 });
  const schedules = useSchedules();
  const points = seriesFromHistory(history.data ?? [], 'views');
  const viewsOf = (fields: Record<string, unknown>) => (typeof fields.views === 'number' ? fields.views : null);
  // Most read first; posts never checked last.
  const posts = [...(published.data ?? [])].sort((a, b) => (viewsOf(b.fields) ?? -1) - (viewsOf(a.fields) ?? -1));
  const checked = posts.filter((post) => viewsOf(post.fields) !== null);
  const total = checked.reduce((sum, post) => sum + (post.fields.views as number), 0);
  const lastCheck = history.data?.at(-1)?.at ?? null;
  // Propose once: a schedule for check-views already there (or waiting for you) shows below instead.
  const scheduled = schedules.data?.some((schedule) => schedule.target.workflow === 'check-views' && schedule.proposal !== 'declined');

  return (
    <Page
      title="Views"
      description="How many people read each published post, from the blog’s stats. Each check keeps its count, so the charts show the trend."
      actions={
        <>
          {schedules.data && !scheduled && (
            <ProposeScheduleButton workflow="check-views" title="Check views every day" cron="0 9 * * *" size="md">
              Check views every day
            </ProposeScheduleButton>
          )}
          <WorkflowButton workflow="check-views" variant="primary">
            Check views
          </WorkflowButton>
        </>
      }
    >
      <Waiting />
      <Metrics>
        <Metric label="Views" value={checked.length > 0 ? total.toLocaleString() : '–'} hint={checked.length > 0 ? `Across ${plural(checked.length, 'post', 'posts')}` : 'Not checked yet'} />
        <Metric
          label="Published posts"
          value={published.data ? posts.length.toLocaleString() : '–'}
          hint={!published.data || posts.length === 0 ? ' ' : checked.length === posts.length ? 'All checked' : `${(posts.length - checked.length).toLocaleString()} not checked yet`}
        />
        <Metric label="Last check" value={lastCheck ? formatAgo(lastCheck) : '–'} hint="scripts/check-views.mjs" />
      </Metrics>

      <Section title="Views over time">
        {history.error || published.error ? (
          <Notice tone="failed">{history.error ?? published.error}</Notice>
        ) : !history.data || !published.data ? (
          <Grid columns={2} gap={8}>
            <Skeleton className="h-48 w-full" />
            <Skeleton className="h-48 w-full" />
          </Grid>
        ) : posts.length === 0 ? (
          <p className="text-body text-fg-secondary">No published posts yet. Once a post is published, Check views starts its chart.</p>
        ) : (
          <Grid columns={2} gap={8}>
            {posts.map((post) => {
              const line = points.filter((point) => point.id === post.id);
              const title = typeof post.fields.title === 'string' && post.fields.title ? post.fields.title : post.id;
              return (
                <Section key={post.id} title={<span className="line-clamp-2">{title}</span>} description={movement(line)}>
                  <LineChart data={line} x="at" series={[{ key: 'value', label: 'Views' }]} height={180} label={`Views of “${title}” over time`} empty="Not checked yet. Check views reads it." />
                </Section>
              );
            })}
          </Grid>
        )}
      </Section>

      <Section title="Schedule" description="The app runs Check views on its own once you turn the schedule on there.">
        <Schedules workflow="check-views" propose={false} />
      </Section>
    </Page>
  );
}
