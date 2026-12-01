import {
  ActionButton,
  Approvals,
  formatCount,
  formatMoney,
  Metric,
  Metrics,
  Page,
  plural,
  RecordTable,
  Section,
  Skeleton,
  StatusDot,
  useApprovals,
  useCollection,
  WorkflowButton,
  type RecordRow,
} from '@dashagent/dashboard';

/** The most leads the figures read in one call. */
const LIMIT = 1000;
const CLOSED = new Set(['won', 'lost']);

/** A lead's deal value, or null when it has none (shown as –, never $0). */
const value = (row: RecordRow) => (typeof row.fields.value === 'number' ? row.fields.value : null);
const sum = (rows: RecordRow[]) => rows.reduce((total, row) => total + (value(row) ?? 0), 0);

/** A figure while it loads: the value's shape, so the row doesn't move when it arrives. */
const loading = <Skeleton className="h-7 w-16" />;

/** The pipeline's figures: what's open and what it's worth, what was won, and what waits for you. */
function Figures() {
  const leads = useCollection('leads', { limit: LIMIT });
  const approvals = useApprovals();
  const rows = leads.data ?? [];
  const open = rows.filter((row) => !CLOSED.has(String(row.fields.stage)));
  const won = rows.filter((row) => row.fields.stage === 'won');
  const waiting = approvals.data?.length ?? 0;
  const ready = leads.data !== undefined;
  const failed = leads.error ? '–' : loading;

  return (
    <Metrics>
      <Metric label="Open leads" value={ready ? formatCount(open.length) : failed} hint={leads.error ? "Couldn't read the leads" : 'Not won or lost yet'} />
      <Metric label="Pipeline" value={ready ? formatMoney(sum(open), 'USD') : failed} hint="The open leads' deal value" />
      <Metric label="Won" value={ready ? formatMoney(sum(won), 'USD') : failed} hint={ready ? plural(won.length, 'deal', 'deals') : 'Deals won'} />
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
        hint={waiting > 0 ? 'Follow-ups to approve' : 'Nothing to decide'}
      />
    </Metrics>
  );
}

/** The pipeline: its figures, its verbs, what waits for you, and every lead with a follow-up on each qualified one. */
export function Home() {
  const waiting = useApprovals().data?.length ?? 0;
  return (
    <Page title="Pipeline" description="Every lead from new to won, what it's worth, and the follow-ups waiting for you.">
      <Figures />
      <Section title="Quick actions">
        <div className="flex flex-wrap items-start gap-2">
          <WorkflowButton workflow="qualify" variant="primary">
            Qualify new leads
          </WorkflowButton>
          <ActionButton name="score-leads">Score leads</ActionButton>
        </div>
      </Section>
      {waiting > 0 && (
        <Section title="Waiting for you" count={waiting}>
          <Approvals />
        </Section>
      )}
      <Section title="Leads">
        <RecordTable
          collection="leads"
          fields={['company', 'contact', 'stage', 'value', 'score']}
          render={{ value: (row) => formatMoney(value(row), 'USD') }}
          rowActions={(row) =>
            row.fields.stage === 'qualified' ? (
              <ActionButton name="send-follow-up" collection="leads" record={row}>
                Send follow-up
              </ActionButton>
            ) : null
          }
          search={{ fields: ['company', 'contact', 'notes'], placeholder: 'Search leads' }}
          filters={[{ field: 'stage' }]}
          details="sheet"
          empty="No leads yet. Runs add them as they find companies to talk to."
        />
      </Section>
    </Page>
  );
}
