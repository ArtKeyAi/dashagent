import {
  Documents,
  EmptyState,
  Feedback,
  formatAgo,
  InboxIcon,
  isActive,
  NewTask,
  Notice,
  Outputs,
  Page,
  RunProblem,
  runMark,
  runTitle,
  Section,
  Sheet,
  StatusMark,
  Table,
  useRun,
  useRuns,
  WorkflowButton,
  type PipelineInfo,
  type RunId,
  type RunInfo,
} from '@dashagent/dashboard';
import { useState } from 'react';
import { actionLabel, type Plan } from '../model';
import { Actions, Figures, folderTitle, Waiting } from '../parts';

/** How many of the latest runs the list shows. */
const RECENT = 20;

/** What someone asked for, in their words when the run took a request; otherwise the workflow's name. */
function workTitle(run: RunInfo, pipeline: PipelineInfo): string {
  const request = run.inputs['request'];
  if (typeof request === 'string' && request.trim()) return request.trim().split('\n')[0]!;
  const workflow = run.workflow && run.workflow !== 'default' ? pipeline.workflows.find((item) => item.id === run.workflow) : null;
  return workflow ? workflow.title : runTitle(run);
}

const filesOf = (run: RunInfo) => run.outputs.filter((file) => file.exists).length;

/** One piece of work in a sheet: the documents it wrote, with previews, and your verdict once it ended. */
function WorkSheet({ runId, title, open, onOpenChange }: { runId: RunId | null; title: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const run = useRun(runId).data;
  return (
    <Sheet
      open={open && runId !== null}
      onOpenChange={onOpenChange}
      title={title}
      description={run ? `${runMark(run).label} · started ${formatAgo(run.startedAt)}` : undefined}
      size="lg"
    >
      {runId && (
        <div className="flex min-w-0 flex-col gap-8">
          {run?.status === 'failed' ? <RunProblem run={run} /> : run?.error && <Notice>{run.error}</Notice>}
          <Section title="Documents">
            <Outputs runId={runId} empty={<p className="text-body text-fg-secondary">This left no documents.</p>} />
          </Section>
          {run && !isActive(run) && <Feedback runId={runId} />}
        </div>
      )}
    </Sheet>
  );
}

/** The latest work, newest first: what was asked, where it stands, and what it wrote. */
function RecentWork({ pipeline }: { pipeline: PipelineInfo }) {
  const runs = useRuns({ limit: RECENT });
  const [open, setOpen] = useState(false);
  // The work shown stays while the sheet slides out.
  const [shown, setShown] = useState<RunInfo | null>(null);

  if (runs.error) return <Notice tone="failed">Couldn't read the latest work: {runs.error}</Notice>;
  if (runs.data && runs.data.length === 0) {
    return (
      <EmptyState icon={InboxIcon} title="Nothing yet">
        What you start here shows in this list with the documents it writes, so you can come back to it.
      </EmptyState>
    );
  }
  return (
    <Section title="Recent work" count={runs.data?.length}>
      <Table<RunInfo>
        rows={runs.data}
        loading={runs.loading && !runs.data}
        rowKey={(run) => run.id}
        caption="Recent work"
        selectedKey={open ? (shown?.id ?? null) : null}
        onRowClick={(run) => {
          setShown(run);
          setOpen(true);
        }}
        columns={[
          {
            key: 'what',
            title: 'What',
            value: (run) => workTitle(run, pipeline),
            render: (run) => (
              <span className="line-clamp-2 [overflow-wrap:anywhere]" title={workTitle(run, pipeline)}>
                {workTitle(run, pipeline)}
              </span>
            ),
          },
          {
            key: 'status',
            title: 'Status',
            width: '184px',
            value: (run) => runMark(run).label,
            render: (run) => (
              <span className="inline-flex min-w-0 items-center gap-2">
                <StatusMark mark={runMark(run)} />
                <span className="truncate" title={runMark(run).label}>
                  {runMark(run).label}
                </span>
              </span>
            ),
          },
          { key: 'files', title: 'Documents', numeric: true, width: '112px', value: filesOf, render: (run) => filesOf(run).toLocaleString() },
          {
            key: 'when',
            title: 'Started',
            width: '128px',
            value: (run) => run.startedAt,
            render: (run) => (
              <span className="whitespace-nowrap text-fg-secondary tabular-nums" title={new Date(run.startedAt).toLocaleString()}>
                {formatAgo(run.startedAt)}
              </span>
            ),
          },
        ]}
      />
      <WorkSheet runId={shown?.id ?? null} title={shown ? workTitle(shown, pipeline) : ''} open={open} onOpenChange={setOpen} />
    </Section>
  );
}

/**
 * The first page of a pipeline that tracks no collections (a skills-only plugin, a writer of documents): its work,
 * titled after the pipeline. It opens on its figures (what waits, what the work costs), its workflows are the
 * actions, what waits for you comes next, then the documents its steps write and the latest work with what each wrote.
 */
export function WorkPage({ pipeline, plan }: { pipeline: PipelineInfo; plan: Plan }) {
  const [first, ...rest] = plan.general;
  // A few actions sit at the top; more than that read better as a list with what each one does.
  const listed = plan.general.length > 2 ? rest : [];

  return (
    <Page
      title={pipeline.name}
      description={pipeline.description ? <span className="line-clamp-2">{pipeline.description}</span> : undefined}
      actions={<Actions workflows={listed.length > 0 ? (first ? [first] : []) : plan.general} />}
    >
      <Figures collections={[]} />
      <Waiting />
      {!first && (
        <Section title="New task" description="Say what should be done. The agent works in this pipeline's folder, with its skills and rules.">
          <NewTask />
        </Section>
      )}
      {listed.length > 0 && (
        <Section title="Other actions" count={listed.length}>
          <ul className="divide-y divide-border">
            {listed.map((workflow) => (
              <li key={workflow.id} className="flex min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3">
                <div className="min-w-0 flex-1 basis-60">
                  <p className="text-body font-medium text-fg [overflow-wrap:anywhere]">{actionLabel(workflow)}</p>
                  {workflow.description && (
                    <p className="line-clamp-2 text-caption text-fg-secondary [overflow-wrap:anywhere]" title={workflow.description}>
                      {workflow.description}
                    </p>
                  )}
                </div>
                <WorkflowButton workflow={workflow.id} size="sm">
                  Start
                </WorkflowButton>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {plan.documents.map((glob) => (
        <Documents key={glob} glob={glob} title={plan.documents.length > 1 ? folderTitle(glob) : 'Documents'} />
      ))}
      <RecentWork pipeline={pipeline} />
    </Page>
  );
}
