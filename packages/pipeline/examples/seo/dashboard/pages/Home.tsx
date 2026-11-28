import {
  formatCount,
  formatUsd,
  Metric,
  Metrics,
  Page,
  plural,
  RecordTable,
  Section,
  StatusDot,
  TaskButton,
  useApprovals,
  useCollection,
  useRuns,
  WorkflowButton,
  type Approval,
} from '@dashagent/dashboard';

/** A collection's rows (with one status), counted without reading every row. */
const useCount = (collection: string, status?: string) => useCollection(collection, { ...(status ? { where: { status } } : {}), limit: 1 }).total;
const figure = (value: number | undefined) => (value === undefined ? '–' : formatCount(value));

/** What waits for you, as the studio says it: "2 to publish, 1 to send". */
function waitingHint(approvals: Approval[]): string {
  const kindOf = (approval: Approval) => (approval.type === 'gate' ? approval.gate.spec.kind : null);
  const publish = approvals.filter((item) => kindOf(item) === 'publish').length;
  const send = approvals.filter((item) => kindOf(item) === 'send').length;
  const other = approvals.length - publish - send;
  const parts = [publish > 0 && `${formatCount(publish)} to publish`, send > 0 && `${formatCount(send)} to send`, other > 0 && `${formatCount(other)} to answer`];
  return parts.filter(Boolean).join(', ') || 'Nothing to decide';
}

/** The studio's figures: what's published, what's on its way, what a post costs, and what waits for you. */
function Figures() {
  const posts = useCount('posts');
  const published = useCount('posts', 'published');
  const approvals = useApprovals().data ?? [];
  // Cost per post: what the finished Write post runs cost, on average (the latest 200 runs).
  const written = (useRuns({ limit: 200 }).data ?? []).filter((run) => run.workflow === 'write-post' && run.status === 'completed');
  const costs = written.map((run) => run.usage.costUsd).filter((cost): cost is number => cost !== null);
  return (
    <Metrics>
      <Metric label="Published posts" value={figure(published)} hint={posts === undefined ? ' ' : posts === 0 ? 'No posts yet' : `Of ${plural(posts, 'post', 'posts')}`} />
      <Metric
        label="In progress"
        value={figure(posts === undefined || published === undefined ? undefined : posts - published)}
        hint="Not published yet"
      />
      <Metric
        label="Cost per post"
        value={costs.length > 0 ? formatUsd(costs.reduce((sum, cost) => sum + cost, 0) / costs.length) : '–'}
        hint={costs.length > 0 ? `Across ${plural(costs.length, 'post', 'posts')} written` : 'Once a post is written'}
      />
      <Metric
        label="Waiting for you"
        value={
          <span className="inline-flex items-center gap-2">
            {formatCount(approvals.length)}
            {approvals.length > 0 && <StatusDot tone="waiting" />}
          </span>
        }
        hint={waitingHint(approvals)}
      />
    </Metrics>
  );
}

/**
 * The studio's home: where the blog stands, the work it starts most, and the topic ideas to write next. Write post on
 * an idea is the connected step: the topic row fills `write-post`'s inputs, so one click turns it into a draft.
 */
export function Home() {
  return (
    <Page title="Home" description="Where the blog stands, and what to write next.">
      <Figures />
      <Section title="Quick actions">
        <div className="flex flex-wrap items-start gap-2">
          <TaskButton
            title="Find new topics"
            prompt="Find three new topics about cafés that aren't in the topics collection yet, and add them with status idea."
            agents={['topic-finder']}
            tier="fast"
            variant="primary"
          >
            Find topics
          </TaskButton>
          <WorkflowButton workflow="find-pages">Find pages</WorkflowButton>
          <WorkflowButton workflow="track-rankings">Check rankings</WorkflowButton>
          <WorkflowButton workflow="check-views">Check views</WorkflowButton>
          <WorkflowButton workflow="grow">Grow traffic</WorkflowButton>
        </div>
      </Section>
      <Section title="Next to write" description="Topic ideas, newest first. Write post drafts one, and it’s published once you approve it.">
        <RecordTable
          collection="topics"
          where={{ status: 'idea' }}
          fields={['title', 'keyword', 'volume']}
          pageSize={5}
          details="sheet"
          rowActions={(row) => (
            <WorkflowButton workflow="write-post" collection="topics" record={row} size="sm">
              Write post
            </WorkflowButton>
          )}
          empty="No topic ideas yet. Find topics adds a few to start with."
        />
      </Section>
    </Page>
  );
}
