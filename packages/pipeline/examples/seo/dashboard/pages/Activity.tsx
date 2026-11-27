import {
  Approvals,
  Feedback,
  History,
  isActive,
  MessageThread,
  NewTask,
  Page,
  RunFacts,
  runTitle,
  Section,
  Sheet,
  useApprovals,
  useRun,
  type RunId,
} from '@dashagent/dashboard';
import { useState } from 'react';

/** The subagents a new task starts with: the ones a post needs, from `write-post` and `outreach`. */
const STARTERS = ['writer', 'editor', 'outreach', 'publisher'];

/** One run in a sheet: what it was and did, how it went (feedback and the recorded reply), and its messages. */
function RunSheet({ runId, open, onOpenChange }: { runId: RunId | null; open: boolean; onOpenChange: (open: boolean) => void }) {
  const run = useRun(runId).data;
  return (
    <Sheet open={open && runId !== null} onOpenChange={onOpenChange} title={run ? runTitle(run) : 'Run'} size="lg">
      {run && (
        <div className="flex min-w-0 flex-col gap-8">
          <RunFacts runId={run.id} />
          {/* Feedback holds its own Feedback and Outcome headings. */}
          {!isActive(run) && <Feedback runId={run.id} />}
          {(run.messages?.length ?? 0) > 0 && (
            <Section title="Messages">
              <MessageThread runId={run.id} />
            </Section>
          )}
        </div>
      )}
    </Sheet>
  );
}

/**
 * The agents' side of the studio, kept apart from its pages (the sidebar's foot): a task for anything the pages don't
 * cover, what the agents ask you, and every run, task and script with what it cost. A run opens in a sheet.
 */
export function Activity() {
  const waiting = useApprovals().data?.length ?? 0;
  const [open, setOpen] = useState(false);
  // The run shown stays while the sheet slides out.
  const [shown, setShown] = useState<RunId | null>(null);
  return (
    <Page title="Activity" description="What the agents did and asked, and a task for anything the pages don’t cover.">
      {waiting > 0 && (
        <Section title="Waiting for you" count={waiting}>
          <Approvals />
        </Section>
      )}
      <Section title="New task" description="The orchestrator hands the ticked subagents work by message. Publishing and sending still wait for you.">
        <NewTask agents={STARTERS} />
      </Section>
      <Section title="Runs">
        <History
          selectedId={open ? shown : null}
          onSelect={(run) => {
            setShown(run.id);
            setOpen(true);
          }}
        />
      </Section>
      <RunSheet runId={shown} open={open} onOpenChange={setOpen} />
    </Page>
  );
}
