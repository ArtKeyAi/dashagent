import {
  ActionButton,
  formatAgo,
  Grid,
  LineChart,
  Metric,
  Metrics,
  Notice,
  Page,
  plural,
  Section,
  seriesFromHistory,
  Skeleton,
  useCollection,
  useRecordHistory,
  type HistoryPoint,
} from '@dashagent/dashboard';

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

/** A collection's rows (with one status), counted without reading every row. */
const useCount = (collection: string, status?: string) => useCollection(collection, { ...(status ? { where: { status } } : {}), limit: 1 }).total;
const of = (total: number | undefined, one: string, many: string, none: string) =>
  total === undefined ? ' ' : total === 0 ? none : `of ${plural(total, one, many)}`;

/** The site's figures: what's read, what's live, where it ranks. */
function Figures() {
  const posts = useCollection('posts', { where: { status: 'published' }, limit: 1000 });
  const allPosts = useCount('posts');
  const live = useCount('backlinks', 'live');
  const found = useCount('backlinks');
  const rankings = useCollection('rankings', { limit: 1000 });
  const views = (posts.data ?? []).map((row) => row.fields.views).filter((value): value is number => typeof value === 'number');
  const ranks = (rankings.data ?? []).map((row) => row.fields.rank).filter((rank): rank is number => typeof rank === 'number');
  const average = ranks.length > 0 ? ranks.reduce((sum, rank) => sum + rank, 0) / ranks.length : null;
  return (
    <Metrics>
      <Metric
        label="Views"
        value={views.length > 0 ? views.reduce((sum, value) => sum + value, 0).toLocaleString() : '–'}
        hint={views.length > 0 ? `Across ${plural(views.length, 'post', 'posts')}` : 'Not checked yet'}
      />
      <Metric label="Published posts" value={posts.data ? posts.data.length.toLocaleString() : '–'} hint={of(allPosts, 'post', 'posts', 'No posts yet')} />
      <Metric label="Live backlinks" value={live === undefined ? '–' : live.toLocaleString()} hint={of(found, 'page found', 'pages found', 'No pages found yet')} />
      <Metric
        label="Average rank"
        value={average === null ? '–' : average.toLocaleString(undefined, { maximumFractionDigits: 1 })}
        hint={ranks.length > 0 ? `Across ${plural(ranks.length, 'keyword', 'keywords')}` : 'Check rankings to start'}
      />
    </Metrics>
  );
}

/**
 * How the published posts do (M6, a measured outcome): `check-views` reads each one's views from the blog's stats and
 * records them on the post, so the posts collection's history holds every count, one chart per post. M6d: check-views
 * is a quick action now; task 4 lets a schedule target an action, and then this page proposes "every day" again.
 */
export function Performance() {
  const history = useRecordHistory('posts', { field: 'views' });
  const published = useCollection('posts', { where: { status: 'published' }, limit: 1000 });
  const points = seriesFromHistory(history.data ?? [], 'views');
  const viewsOf = (fields: Record<string, unknown>) => (typeof fields.views === 'number' ? fields.views : null);
  // Most read first; posts never checked last.
  const posts = [...(published.data ?? [])].sort((a, b) => (viewsOf(b.fields) ?? -1) - (viewsOf(a.fields) ?? -1));
  const lastCheck = history.data?.at(-1)?.at ?? null;

  return (
    <Page
      title="Performance"
      description={lastCheck ? `Views from the blog’s stats, last checked ${formatAgo(lastCheck)}.` : 'Views from the blog’s stats, with rankings and links beside them.'}
      actions={
        <ActionButton name="check-views" variant="primary">
          Check views
        </ActionButton>
      }
    >
      <Figures />

      <Section title="Views over time">
        {history.error || published.error ? (
          <Notice tone="failed">Couldn't read the views: {history.error ?? published.error}</Notice>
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
                <Section key={post.id} title={<span className="line-clamp-2" title={title}>{title}</span>} description={movement(line)}>
                  <LineChart data={line} x="at" series={[{ key: 'value', label: 'Views' }]} height={180} label={`Views of “${title}” over time`} empty="Not checked yet. Check views reads it." />
                </Section>
              );
            })}
          </Grid>
        )}
      </Section>

    </Page>
  );
}
