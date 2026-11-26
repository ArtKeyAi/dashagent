import { MessageThread, NewTask, Page, Section, runTitle, useRuns } from '@dashagent/dashboard';

/** The subagents a new task starts with: the ones a post needs, from `write-post` and `outreach`. */
const STARTERS = ['writer', 'editor', 'outreach', 'publisher'];

/**
 * An ad-hoc task across workflows: say what should be done and tick the subagents it may use. The orchestrator hands
 * them work by message; publishing and sending still wait for your approval in the app.
 */
export function NewTaskPage() {
  const latest = useRuns().data?.find((run) => run.kind === 'task' && (run.messages?.length ?? 0) > 0);
  return (
    <Page title="New task" description="Anything the workflows don’t cover. The orchestrator hands the ticked subagents work by message, and publishing or sending still waits for you.">
      <NewTask agents={STARTERS} />
      {latest && (
        <Section title="Latest task" description={runTitle(latest)}>
          <MessageThread runId={latest.id} />
        </Section>
      )}
    </Page>
  );
}
