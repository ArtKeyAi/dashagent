import {
  Approvals,
  formatAgo,
  formatCount,
  formatUsd,
  Metric,
  Metrics,
  plural,
  Section,
  Skeleton,
  StatusDot,
  useApprovals,
  useRuns,
  WorkflowButton,
  type CollectionInfo,
  type WorkflowInfo,
} from '@dashagent/dashboard';
import { actionLabel } from './model';

/**
 * What the runs wait for you to decide (a send, a publish, a question), on whichever page you're on. Money, publish,
 * send and delete approvals open the app's own sheet: a dashboard can't approve them itself.
 */
export function Waiting() {
  const waiting = useApprovals().data?.length ?? 0;
  if (waiting === 0) return null;
  return (
    <Section title="Waiting for you" count={waiting}>
      <Approvals />
    </Section>
  );
}

/** A page's actions: one button per workflow, named for what it does. The first is the page's primary action. */
export function Actions({ workflows }: { workflows: WorkflowInfo[] }) {
  if (workflows.length === 0) return null;
  return (
    <>
      {workflows.map((workflow, index) => (
        <WorkflowButton key={workflow.id} workflow={workflow.id} variant={index === 0 ? 'primary' : 'secondary'}>
          {actionLabel(workflow)}
        </WorkflowButton>
      ))}
    </>
  );
}

/** The home's fast actions: every workflow as a button, the named ones first and the catch-all default last. */
export function QuickActions({ workflows }: { workflows: WorkflowInfo[] }) {
  if (workflows.length === 0) return null;
  const ordered = [...workflows].sort((a, b) => Number(a.id === 'default') - Number(b.id === 'default'));
  return (
    <Section title="Quick actions">
      <div className="flex flex-wrap items-start gap-2">
        <Actions workflows={ordered} />
      </div>
    </Section>
  );
}

const DAY = 86_400_000;
/** The most runs the figures read: the app lists at most 200. */
const RUNS = 200;
/** How many collections get a figure: the row keeps room for what waits and what the work costs. */
const COUNTED = 2;

const monthStart = (now: number) => {
  const date = new Date(now);
  return new Date(date.getFullYear(), date.getMonth(), 1).getTime();
};

/** A figure while it loads: the value's shape, so the row doesn't move when it arrives. */
const loading = <Skeleton className="h-7 w-16" />;

/**
 * The pipeline's figures, worked out at run time: the first collections' rows, what waits for you, and this month's
 * spend when the runs report a cost (else the runs of the last 7 days). Four at most, so they stay on one row.
 */
export function Figures({ collections }: { collections: CollectionInfo[] }) {
  const runs = useRuns({ limit: RUNS });
  const approvals = useApprovals();
  const now = Date.now();
  const list = runs.data ?? [];
  // A full list may leave older runs out: its figures say "at least".
  const full = list.length >= RUNS;
  const reported = list.some((run) => run.usage.costUsd !== null);
  const month = list.filter((run) => run.startedAt >= monthStart(now));
  const week = list.filter((run) => run.startedAt >= now - 7 * DAY);
  const spent = month.reduce((sum, run) => sum + (run.usage.costUsd ?? 0), 0);
  const waiting = approvals.data?.length ?? 0;

  const work = runs.error ? (
    <Metric label="Runs" value="–" hint="Couldn't read the runs" />
  ) : reported ? (
    <Metric label="Spent this month" value={formatUsd(spent)} hint={full ? `Across the latest ${formatCount(RUNS)} runs` : `Across ${plural(month.length, 'run', 'runs')}`} />
  ) : (
    <Metric
      label="Runs"
      value={runs.data ? `${formatCount(week.length)}${full && week.length === list.length ? '+' : ''}` : loading}
      hint="In the last 7 days"
    />
  );

  return (
    <Metrics>
      {collections.slice(0, COUNTED).map((collection) => (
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
      {work}
    </Metrics>
  );
}

/** A folder glob's name as a heading: `contracts/**` → "Contracts". */
export function folderTitle(glob: string): string {
  const name = glob.replace(/\/\*\*$/, '').split('/').at(-1) ?? glob;
  const words = name.replace(/[-_]+/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : 'Documents';
}
