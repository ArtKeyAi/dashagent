import { gatePayload, type GateState, type RequestAnswer, type RunInfo } from '@halfdesk/types';
import {
  cn,
  Input,
  LoadingButton,
  PermissionCard,
  QuestionCard,
  StatusDot,
  type PermissionState,
  type QuestionState,
} from '@halfdesk/ui';
import { useId, useState, type ReactNode } from 'react';
import { answer, decide } from '../../react/actions';
import { useActions } from '../../react/actions-run';
import { useApprovals, useSuite } from '../../react/hooks';
import type { Approval } from '../../react/live';
import { agentNames, describeEstimate, formatPrice, gateKindLabel, runTitle } from '../format';
import { errorMessage } from './util';

type RequestUi = { state: PermissionState | QuestionState; error?: string | null; note?: string; answers?: Record<string, string> };

/**
 * Everything the suite's runs wait for you to decide, oldest first: gates (with the declared price and the expected
 * agent usage) and steps' permission and question requests. Renders nothing when nothing waits, unless `empty` says
 * what to show then.
 */
export function Approvals({ empty }: { empty?: ReactNode }) {
  const { data } = useApprovals();
  const [ui, setUi] = useState<Record<string, RequestUi>>({});

  if (!data || data.length === 0) return empty ? <>{empty}</> : null;

  const send = async (approval: Approval, reply: RequestAnswer, sending: RequestUi['state'], done: RequestUi) => {
    if (approval.type === 'gate') return;
    const id = approval.request.requestId;
    setUi((current) => ({ ...current, [id]: { state: sending } }));
    try {
      await answer({ runId: approval.run.id, requestId: id, answer: reply });
      setUi((current) => ({ ...current, [id]: done }));
    } catch (cause) {
      setUi((current) => ({ ...current, [id]: { state: 'pending', error: errorMessage(cause) } }));
    }
  };

  return (
    <div className="flex flex-col gap-3" aria-label="Waiting for you">
      {data.map((approval) => {
        if (approval.type === 'gate') {
          return <GateCard key={approval.key} run={approval.run} gate={approval.gate} stepTitle={approval.stepTitle} />;
        }
        const state = ui[approval.request.requestId] ?? { state: 'pending' };
        const agentName = `${agentNames[approval.run.agentId]}, in “${approval.stepTitle}” (${runTitle(approval.run)}),`;
        if (approval.type === 'permission') {
          const { request } = approval;
          return (
            <PermissionCard
              key={approval.key}
              className="appear"
              request={request}
              agentName={agentName}
              state={state.state as PermissionState}
              note={state.note}
              error={state.error}
              onAllow={() => void send(approval, { type: 'permission', decision: 'allow' }, 'allowing', { state: 'allowed' })}
              onDeny={(note) =>
                void send(approval, { type: 'permission', decision: 'deny', ...(note ? { message: note } : {}) }, 'denying', {
                  state: 'denied',
                  note: note || undefined,
                })
              }
            />
          );
        }
        return (
          <QuestionCard
            key={approval.key}
            className="appear"
            questions={approval.request.questions}
            agentName={agentNames[approval.run.agentId]}
            state={state.state as QuestionState}
            answers={state.answers}
            error={state.error}
            onSubmit={(answers) => void send(approval, { type: 'question', answers }, 'sending', { state: 'answered', answers })}
          />
        );
      })}
    </div>
  );
}

/**
 * A step waiting for approval before it starts: what it does and what it acts on (the recipient, subject, a body
 * snippet, the attachment, the row), the price on a money gate, and the agent usage to expect. Approve runs the step; Reject ends the run, with the comment as the reason. Any gate kind, money,
 * publish, send and delete included (the user's decision of 2026-11-30); the run records it as decided from the dashboard.
 */
export function GateCard({ run, gate, stepTitle, className }: { run: RunInfo; gate: GateState; stepTitle: string; className?: string }) {
  const titleId = useId();
  const commentId = useId();
  const [comment, setComment] = useState('');
  const [sending, setSending] = useState<'approve' | 'reject' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const send = async (decision: 'approve' | 'reject') => {
    setSending(decision);
    setError(null);
    try {
      const text = comment.trim();
      await decide({ runId: run.id, stepId: gate.stepId, decision, ...(text ? { comment: text } : {}) });
    } catch (cause) {
      setError(errorMessage(cause));
      setSending(null);
    }
  };

  const title = gate.spec.label ?? `Run “${stepTitle}”`;
  const actions = useActions().data;
  const workflows = useSuite().data?.workflows;
  const actionName = /^action:([^#]+)#/.exec(gate.stepId)?.[1];
  const fields = actionName
    ? (actions?.find((action) => action.name === actionName)?.inputs ?? [])
    : (workflows?.find((workflow) => workflow.id === (run.workflow ?? 'default'))?.inputs ?? []);
  const payload = gatePayload(gate, run, fields);

  return (
    <section role="group" aria-labelledby={titleId} className={cn('appear min-w-0 rounded-md border border-border bg-bg p-4 select-text', className)}>
      <p className="flex min-w-0 items-center gap-2 text-caption text-fg-secondary">
        <StatusDot tone="waiting" />
        <span className="truncate">Waiting for your approval · {runTitle(run)}</span>
      </p>
      <h3 id={titleId} className="mt-2 text-body font-medium text-fg [overflow-wrap:anywhere]">
        {title}
      </h3>
      <p className="text-body text-fg-secondary [overflow-wrap:anywhere]">
        {gateKindLabel(gate.spec.kind)}. {!gate.spec.label ? 'The step starts once you approve.' : run.steps.some((step) => step.id === gate.stepId) ? `“${stepTitle}” starts once you approve.` : 'It runs once you approve.'}
      </p>

      {payload.length > 0 && (
        <dl aria-label="What it acts on" className="mt-3 grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-3 gap-y-1 text-caption">
          {payload.map((row, index) => (
            <div key={`${row.label}-${index}`} className="contents">
              <dt className="max-w-40 truncate text-fg-tertiary" title={row.label}>
                {row.label}
              </dt>
              <dd className="line-clamp-3 min-w-0 text-fg [overflow-wrap:anywhere]" title={row.value}>
                {row.value}
              </dd>
            </div>
          ))}
        </dl>
      )}
      <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-caption">
        {gate.spec.kind === 'money' && (
          <>
            <dt className="text-fg-tertiary">Paid action</dt>
            <dd className="text-fg tabular-nums [overflow-wrap:anywhere]">{gate.spec.cost ? formatPrice(gate.spec.cost) : 'No price declared'}</dd>
          </>
        )}
        {/* A script action's own run uses no agent: nothing to estimate. */}
        {(run.kind !== 'action' || gate.estimate) && (
          <>
            <dt className="text-fg-tertiary">Agent usage</dt>
            <dd className="text-fg tabular-nums [overflow-wrap:anywhere]">{describeEstimate(gate.estimate)}</dd>
          </>
        )}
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
        <LoadingButton loading={sending === 'reject'} disabled={sending === 'approve'} onClick={() => void send('reject')}>
          Reject
        </LoadingButton>
        <LoadingButton variant="primary" loading={sending === 'approve'} disabled={sending === 'reject'} onClick={() => void send('approve')}>
          Approve
        </LoadingButton>
      </div>
    </section>
  );
}
