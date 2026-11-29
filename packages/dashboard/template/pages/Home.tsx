import {
  ActionButton,
  Approvals,
  formatAgo,
  formatCount,
  formatUsd,
  Metric,
  Metrics,
  Page,
  plural,
  RecordTable,
  Section,
  Skeleton,
  StatusDot,
  useActions,
  useApprovals,
  useRuns,
  WorkflowButton,
  type CollectionInfo,
  type SuiteInfo,
  type WorkflowInfo,
} from '@dashagent/dashboard';

/** The reserved collection of recorded outcomes: data, not a section of its own. */
const OUTCOMES = 'outcomes';
/** The most runs the figures read: the app lists at most 200. */
const RUNS = 200;
const DAY = 86_400_000;
/** A table shows this many fields; a row's sheet shows every one. */
const COLUMNS = 5;

const monthStart = (now: number) => {
  const date = new Date(now);
  return new Date(date.getFullYear(), date.getMonth(), 1).getTime();
};

/** A figure while it loads: the value's shape, so the row doesn't move when it arrives. */
const loading = <Skeleton className="h-7 w-16" />;

/**
 * The suite's figures: its first two collections' rows, what waits for you, and this month's spend when the runs
 * report a cost (else the runs of the last 7 days). Four at most, so they stay on one row.
 */
function Figures({ collections }: { collections: CollectionInfo[] }) {
  const runs = useRuns({ limit: RUNS });
  const approvals = useApprovals();
  const now = Date.now();
  const list = runs.data ?? [];
  // A full list may leave older runs out: its figures say "at least".
  const full = list.length >= RUNS;
  const month = list.filter((run) => run.startedAt >= monthStart(now));
  const week = list.filter((run) => run.startedAt >= now - 7 * DAY);
  const waiting = approvals.data?.length ?? 0;
  const costs = month.flatMap((run) => (run.usage.costUsd === null ? [] : [run.usage.costUsd]));

  return (
    <Metrics>
      {collections.slice(0, 2).map((collection) => (
        <Metric
          key={collection.name}
          label={collection.title}
          value={formatCount(collection.count)}
          hint={collection.updatedAt ? `Changed ${formatAgo(collection.updatedAt)}` : 'None yet'}
        />
      ))}
      <Metric
        label="Waiting for you"
        value={
          approvals.data ? (
            <span className="inline-flex items-center gap-2">
              {formatCount(waiting)}
              {waiting > 0 && <StatusDot tone="waiting" />}
            </span>
          ) : approvals.error ? (
            '–'
          ) : (
            loading
          )
        }
        hint={approvals.error ? "Couldn't read what waits" : waiting > 0 ? 'Approvals and questions' : 'Nothing to decide'}
      />
      {runs.error ? (
        <Metric label="Runs" value="–" hint="Couldn't read the runs" />
      ) : costs.length > 0 ? (
        <Metric
          label="Spent this month"
          value={formatUsd(costs.reduce((sum, cost) => sum + cost, 0))}
          hint={full ? `Across the latest ${formatCount(RUNS)} runs` : `Across ${plural(month.length, 'run', 'runs')}`}
        />
      ) : (
        <Metric label="Runs" value={runs.data ? `${formatCount(week.length)}${full && week.length === list.length ? '+' : ''}` : loading} hint="In the last 7 days" />
      )}
    </Metrics>
  );
}

/** The default workflow (the SOP) is titled after the suite, so its button gets a verb instead. */
const label = (workflow: WorkflowInfo) => (workflow.id !== 'default' ? workflow.title : workflow.inputs.some((input) => input.id === 'request') ? 'New request' : 'Start');

/** The suite's verbs: every workflow (named ones first, the SOP last) and every action, the first one primary. */
function QuickActions({ workflows }: { workflows: WorkflowInfo[] }) {
  const actions = useActions().data ?? [];
  const ordered = [...workflows].sort((a, b) => Number(a.id === 'default') - Number(b.id === 'default'));
  if (ordered.length + actions.length === 0) return null;
  return (
    <Section title="Quick actions">
      <div className="flex flex-wrap items-start gap-2">
        {ordered.map((workflow, index) => (
          <WorkflowButton key={workflow.id} workflow={workflow.id} variant={index === 0 ? 'primary' : 'secondary'}>
            {label(workflow)}
          </WorkflowButton>
        ))}
        {actions.map((action, index) => (
          <ActionButton key={action.name} name={action.name} variant={ordered.length === 0 && index === 0 ? 'primary' : 'secondary'}>
            {action.title}
          </ActionButton>
        ))}
      </div>
    </Section>
  );
}

/** A collection's table: its short fields, with search and a details sheet. */
function Collection({ collection }: { collection: CollectionInfo }) {
  const fields = collection.fields
    .filter((field) => field.type !== 'longText')
    .slice(0, COLUMNS)
    .map((field) => field.id);
  return (
    <Section title={collection.title} count={collection.count}>
      <RecordTable
        collection={collection.name}
        fields={fields}
        search
        details="sheet"
        empty={`No ${collection.title.toLowerCase()} yet. The suite's agents and actions add them as they work.`}
      />
    </Section>
  );
}

/**
 * The suite's first page: its figures, its verbs, what waits for you and its data. A Create replaces it with the
 * field's own home ("Studio", "Desk"): the figures that matter there, and its main verbs.
 */
export function Home({ suite }: { suite: SuiteInfo }) {
  const waiting = useApprovals().data?.length ?? 0;
  const collections = suite.collections.filter((collection) => collection.name !== OUTCOMES);
  return (
    <Page title={suite.name} description={suite.description ? <span className="line-clamp-2">{suite.description}</span> : undefined}>
      <Figures collections={collections} />
      <QuickActions workflows={suite.workflows} />
      {waiting > 0 && (
        <Section title="Waiting for you" count={waiting}>
          <Approvals />
        </Section>
      )}
      {collections.map((collection) => (
        <Collection key={collection.name} collection={collection} />
      ))}
    </Page>
  );
}
