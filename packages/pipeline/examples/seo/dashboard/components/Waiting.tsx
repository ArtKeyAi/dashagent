import { GateCard, Section, useApprovals, type GateKind } from '@dashagent/dashboard';

/**
 * The decisions waiting on this page's work, as the field says them: a post to publish on Posts, a pitch to send on
 * Backlinks. Each card shows what it costs; its button opens the app's approval sheet, because a dashboard can't
 * approve a publish or a send itself. Everything else that waits (an agent's question) shows in Activity.
 */
export function Waiting({ kinds, title }: { kinds: GateKind[]; title: string }) {
  const gates = (useApprovals().data ?? []).flatMap((approval) => (approval.type === 'gate' && kinds.includes(approval.gate.spec.kind) ? [approval] : []));
  if (gates.length === 0) return null;
  return (
    <Section title={title} count={gates.length}>
      <div className="flex flex-col gap-3">
        {gates.map((approval) => (
          <GateCard key={approval.key} run={approval.run} gate={approval.gate} stepTitle={approval.stepTitle} />
        ))}
      </div>
    </Section>
  );
}
