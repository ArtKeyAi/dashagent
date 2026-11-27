import { Approvals, Section, useApprovals, WorkflowButton, type WorkflowInfo } from '@dashagent/dashboard';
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

/** A folder glob's name as a heading: `contracts/**` → "Contracts". */
export function folderTitle(glob: string): string {
  const name = glob.replace(/\/\*\*$/, '').split('/').at(-1) ?? glob;
  const words = name.replace(/[-_]+/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : 'Documents';
}
