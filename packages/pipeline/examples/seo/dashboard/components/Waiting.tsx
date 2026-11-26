import { Approvals, Section, useApprovals } from '@dashagent/dashboard';

/**
 * What the runs wait for you to decide, on the page where they were started: a pitch's send or a post's publish.
 * Their cards open the app's approval sheet; a dashboard can't approve them itself.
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
