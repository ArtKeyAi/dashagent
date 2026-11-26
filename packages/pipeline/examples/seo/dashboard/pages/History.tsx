import { Feedback, Grid, History, MessageThread, Page, RunFacts, Section, useRun } from '@dashagent/dashboard';
import { useState } from 'react';

/** Every run, task and script, with its result, cost, feedback and recorded outcome; a task's messages beside it. */
export function HistoryPage() {
  const [selected, setSelected] = useState<string | null>(null);
  const run = useRun(selected).data;
  return (
    <Page title="History" description="Every workflow run, task and script: who started it, what it cost, and what it changed.">
      <Grid columns="aside-main" gap={8}>
        <History onSelect={(chosen) => setSelected(chosen.id)} selectedId={selected} />
        {run ? (
          <div className="flex min-w-0 flex-col gap-8">
            <Section title="This run">
              <RunFacts runId={run.id} />
            </Section>
            {/* Feedback holds its own Feedback and Outcome headings. */}
            <Section title="How it went">
              <Feedback runId={run.id} />
            </Section>
            {(run.messages?.length ?? 0) > 0 && (
              <Section title="Messages">
                <MessageThread runId={run.id} />
              </Section>
            )}
          </div>
        ) : (
          <p className="text-body text-fg-secondary">Pick a run to see its messages and leave feedback.</p>
        )}
      </Grid>
    </Page>
  );
}
