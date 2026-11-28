import type { GateState, RunInfo } from '@dashagent/types';
import { Ban, Check } from 'lucide-react';
import { useId, useState } from 'react';
import { StatusDot } from '@dashagent/ui';
import { Input } from '@dashagent/ui';
import { LoadingButton } from '@dashagent/ui';
import { call, errorMessage } from '@/lib/data';
import { formatAgo } from '@dashagent/ui';
import { cn } from '@dashagent/ui';
import { describeEstimate, formatPrice, gateKindLabel } from './describe';

/**
 * A step waiting for approval before it starts: what it does, the price the pipeline declares for it, and the agent
 * usage to expect. Approve runs the step; Reject ends the run, with the comment as the reason.
 */
export function GateCard({
  run,
  gate,
  stepTitle,
  flat = false,
  onDecided,
}: {
  run: RunInfo;
  gate: GateState;
  stepTitle: string;
  /** Inside another card (the chat's run card): no border of its own, because cards never nest. */
  flat?: boolean;
  onDecided?: (run: RunInfo) => void;
}) {
  const titleId = useId();
  const commentId = useId();
  const [comment, setComment] = useState('');
  const [sending, setSending] = useState<'approve' | 'reject' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const decide = async (decision: 'approve' | 'reject') => {
    setSending(decision);
    setError(null);
    try {
      const text = comment.trim();
      const next = await call('runs.decide', { runId: run.id, stepId: gate.stepId, decision, ...(text ? { comment: text } : {}) });
      onDecided?.(next);
    } catch (cause) {
      setError(errorMessage(cause));
      setSending(null);
    }
  };

  const title = gate.spec.label ?? `Run “${stepTitle}”`;

  return (
    <section
      role="group"
      aria-labelledby={titleId}
      className={cn('appear min-w-0 select-text', flat ? 'border-t border-border pt-3' : 'rounded-md border border-border bg-bg p-4')}
    >
      <p className="flex items-center gap-2 text-caption text-fg-secondary">
        <StatusDot tone="waiting" />
        Waiting for your approval
      </p>
      <h3 id={titleId} className="mt-2 text-body font-medium text-fg [overflow-wrap:anywhere]">
        {title}
      </h3>
      <p className="text-body text-fg-secondary [overflow-wrap:anywhere]">
        {gateKindLabel(gate.spec.kind)}. {!gate.spec.label ? 'The step starts once you approve.' : run.steps.some((step) => step.id === gate.stepId) ? `“${stepTitle}” starts once you approve.` : 'It runs once you approve.'}
      </p>

      <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-caption">
        <dt className="text-fg-tertiary">Paid action</dt>
        <dd className="text-fg tabular-nums [overflow-wrap:anywhere]">{gate.spec.cost ? formatPrice(gate.spec.cost) : 'No price declared'}</dd>
        <dt className="text-fg-tertiary">Agent usage</dt>
        <dd className="text-fg tabular-nums [overflow-wrap:anywhere]">{describeEstimate(gate.estimate)}</dd>
      </dl>

      <div className="mt-3">
        <label htmlFor={commentId} className="sr-only">
          Comment, sent with your decision
        </label>
        <Input
          id={commentId}
          value={comment}
          disabled={sending !== null}
          maxLength={4000}
          placeholder="Add a comment (optional)"
          onChange={(event) => setComment(event.target.value)}
        />
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
        {error && (
          <p role="alert" className="mr-auto min-w-0 flex-1 basis-full text-caption text-fg-secondary [overflow-wrap:anywhere]">
            <StatusDot tone="failed" className="mr-2 inline-block align-middle" />
            {error}
          </p>
        )}
        <LoadingButton loading={sending === 'reject'} disabled={sending === 'approve'} onClick={() => void decide('reject')}>
          Reject
        </LoadingButton>
        <LoadingButton variant="primary" loading={sending === 'approve'} disabled={sending === 'reject'} onClick={() => void decide('approve')}>
          Approve
        </LoadingButton>
      </div>
    </section>
  );
}

/**
 * A gate already answered, folded to one line under its step: approved or rejected (and whether by the dashboard), its
 * kind and label, price, when, and the comment. `target` names what it held when no step row does. `all`: the run was
 * started with "Approve everything".
 */
export function DecidedGate({ gate, now, target, all = false }: { gate: GateState; now: number; target?: string; all?: boolean }) {
  const approved = gate.state === 'approved';
  const Icon = approved ? Check : Ban;
  const what = [gate.spec.kind === 'approval' ? null : gateKindLabel(gate.spec.kind), gate.spec.label ?? target].filter(Boolean).join(': ');
  return (
    <p className="flex min-w-0 items-start gap-1.5 text-caption text-fg-secondary">
      <Icon className="mt-px size-3.5 shrink-0 text-fg-tertiary" strokeWidth={1.75} aria-hidden />
      <span className="min-w-0 [overflow-wrap:anywhere]">
        <span className="text-fg">
          {approved ? (gate.decidedBy === 'preapproved' ? (all ? 'Approved everything, by you' : 'Pre-approved by you') : 'Approved') : 'Rejected'}
          {gate.byDashboard && ' by the dashboard'}
        </span>
        {what && ` · ${what}`}
        {gate.spec.cost && ` · ${formatPrice(gate.spec.cost)}`}
        {gate.decidedAt !== null && ` · ${formatAgo(Math.min(gate.decidedAt, now), now)}`}
        {gate.comment && <span className="text-fg-tertiary"> · “{gate.comment}”</span>}
      </span>
    </p>
  );
}
