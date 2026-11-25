import {
  EmptyState,
  FileIcon,
  formatAgo,
  Grid,
  latestWithOutputs,
  Outputs,
  Page,
  RunButton,
  runTitle,
  Section,
  Table,
  useRuns,
  type RunId,
  type RunInfo,
} from '@dashagent/dashboard';
import { useState } from 'react';

export function OutputsPage() {
  const runs = useRuns().data;
  const withFiles = (runs ?? []).filter((run) => run.outputs.length > 0);
  const [selected, setSelected] = useState<RunId | null>(null);
  const shown = selected && withFiles.some((run) => run.id === selected) ? selected : (latestWithOutputs(runs)?.id ?? withFiles[0]?.id ?? null);
  const current = withFiles.find((run) => run.id === shown);

  return (
    <Page title="Outputs" description="The files each run wrote, newest first. Open one in its app, show it in its folder, or copy it.">
      {runs && withFiles.length === 0 ? (
        <EmptyState icon={FileIcon} title="No outputs yet" action={<RunButton />}>
          Files each run writes show here, with previews for images, video, audio and text.
        </EmptyState>
      ) : (
        <Grid columns="aside-main" gap={8}>
          <Section title="Runs with files" count={runs ? withFiles.length : undefined}>
            <Table<RunInfo>
              rows={runs ? withFiles : undefined}
              loading={!runs}
              rowKey={(run) => run.id}
              selectedKey={shown}
              onRowClick={(run) => setSelected(run.id)}
              caption="Runs with files"
              columns={[
                { key: 'run', title: 'Run', render: runTitle, value: (run) => run.startedAt },
                { key: 'files', title: 'Files', numeric: true, width: '72px', value: (run) => run.outputs.length, render: (run) => run.outputs.length.toLocaleString() },
                {
                  key: 'when',
                  title: 'When',
                  width: '132px',
                  value: (run) => run.endedAt ?? run.startedAt,
                  render: (run) => <span className="text-fg-secondary">{formatAgo(run.endedAt ?? run.startedAt)}</span>,
                },
              ]}
            />
          </Section>
          <Section title={current ? runTitle(current) : 'Files'}>
            <Outputs runId={shown} />
          </Section>
        </Grid>
      )}
    </Page>
  );
}
