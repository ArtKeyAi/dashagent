import {
  AgentBox,
  Approvals,
  Button,
  formatDuration,
  formatUsd,
  Grid,
  Metric,
  Metrics,
  Outputs,
  Page,
  plural,
  RunButton,
  Section,
  Skeleton,
  Sparkline,
  Stack,
  Stages,
  useApprovals,
  usePages,
  usePipeline,
  useRuns,
  WorkflowButton,
  type RunInfo,
  type WorkflowInfo,
} from '@dashagent/dashboard';

const DAY = 86_400_000;
/** The most runs one call returns: enough for a month of most pipelines. */
const RUNS = 200;

/** The pipeline's runs of the last 30 days, as four figures with a two-week trend. */
function Summary({ runs }: { runs: RunInfo[] }) {
  const now = Date.now();
  // A busy pipeline may have more runs in 30 days than one list holds: then say what the figures cover.
  const span = runs.length >= RUNS && runs.at(-1)!.startedAt > now - 30 * DAY ? `Latest ${RUNS} runs` : 'Last 30 days';
  const recent = runs.filter((run) => run.kind === 'pipeline' && run.startedAt > now - 30 * DAY);
  const ended = recent.filter((run) => run.endedAt !== null && run.status !== 'undone');
  const completed = ended.filter((run) => run.status === 'completed');
  // Some agents (and coordinators) report no cost: show none rather than $0.00.
  const priced = recent.filter((run) => run.usage.costUsd !== null);
  const spend = priced.reduce((total, run) => total + (run.usage.costUsd ?? 0), 0);
  // Wall-clock time, start to end, as each run's own row shows it (waiting at a gate included).
  const durations = completed.map((run) => (run.endedAt ?? run.startedAt) - run.startedAt).sort((a, b) => a - b);
  const median = durations.length > 0 ? durations[Math.floor(durations.length / 2)]! : null;
  const perDay = Array.from({ length: 14 }, (_, index) => {
    const start = new Date(now - (13 - index) * DAY).setHours(0, 0, 0, 0);
    return recent.filter((run) => run.startedAt >= start && run.startedAt < start + DAY).length;
  });
  const costs = recent.slice(0, 14).reverse().map((run) => run.usage.costUsd);

  return (
    <Metrics>
      <Metric label="Runs" value={recent.length.toLocaleString()} hint={span} trend={<Sparkline values={perDay} label="Runs per day, last 14 days" />} />
      <Metric
        label="Completed"
        value={ended.length > 0 ? `${Math.round((completed.length / ended.length) * 100)}%` : '–'}
        hint={ended.length > 0 ? `${completed.length.toLocaleString()} of ${plural(ended.length, 'finished run', 'finished runs')}` : 'No finished runs yet'}
      />
      <Metric
        label="Agent usage"
        value={priced.length > 0 ? formatUsd(spend) : '–'}
        hint={priced.length > 0 ? span : 'Not reported by the agent'}
        trend={<Sparkline values={costs} label="Cost of the last runs" format={formatUsd} />}
      />
      <Metric label="Typical run" value={median !== null ? formatDuration(median) : '–'} hint="Median of completed runs" />
    </Metrics>
  );
}

/** What a workflow does, in a few words: the steps it runs (not those turned off), or the subagents a free one may use. */
function shape(workflow: WorkflowInfo): string {
  if (workflow.kind === 'steps') return plural(workflow.steps.filter((step) => step.enabled !== false).length, 'step', 'steps');
  return `Free, with ${plural(workflow.agents.length, 'subagent', 'subagents')}`;
}

/** The pipeline's other workflows (the default one is Run), each with its own Run. */
function Workflows({ workflows }: { workflows: WorkflowInfo[] }) {
  return (
    <ul className="divide-y divide-border">
      {workflows.map((workflow) => (
        <li key={workflow.id} className="flex min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3">
          <div className="min-w-0 flex-1 basis-60">
            <p className="text-body font-medium text-fg [overflow-wrap:anywhere]">{workflow.title}</p>
            <p className="line-clamp-2 text-caption text-fg-secondary [overflow-wrap:anywhere]" title={workflow.description ?? undefined}>
              {workflow.description ? `${shape(workflow)} · ${workflow.description}` : shape(workflow)}
            </p>
          </div>
          <WorkflowButton workflow={workflow.id} size="sm">
            Run
          </WorkflowButton>
        </li>
      ))}
    </ul>
  );
}

export function Overview() {
  const pipeline = usePipeline().data;
  const runs = useRuns({ limit: RUNS }).data;
  const waiting = useApprovals().data?.length ?? 0;
  const { go } = usePages();
  const others = pipeline?.workflows.filter((workflow) => workflow.id !== 'default') ?? [];

  return (
    <Page
      title={pipeline ? pipeline.name : <Skeleton className="h-7 w-56" />}
      description={
        pipeline?.description ? (
          <span className="line-clamp-2" title={pipeline.description}>
            {pipeline.description}
          </span>
        ) : undefined
      }
      actions={<RunButton />}
    >
      {runs && runs.length > 0 && <Summary runs={runs} />}

      {waiting > 0 && (
        <Section title="Waiting for you" count={waiting}>
          <Approvals />
        </Section>
      )}

      <Grid columns="main-aside" gap={8}>
        <Stack gap={8}>
          <Section title="Current run" card>
            <Stages />
          </Section>
          {others.length > 0 && (
            <Section title="Workflows" count={others.length} description="Saved recipes over the pipeline's subagents and scripts.">
              <Workflows workflows={others} />
            </Section>
          )}
          <Section
            title="Latest outputs"
            actions={
              runs?.some((run) => run.outputs.length > 0) ? (
                <Button variant="ghost" size="sm" onClick={() => go('outputs')}>
                  All outputs
                </Button>
              ) : undefined
            }
          >
            <Outputs limit={4} />
          </Section>
        </Stack>
        <Section title="Ask the agent" card>
          <AgentBox />
        </Section>
      </Grid>
    </Page>
  );
}
