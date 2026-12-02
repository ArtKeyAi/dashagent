import type { GateState, PendingReview, SuiteDetail, RunId, RunInfo, SafetyChange, SafetyState } from '@halfdesk/types';
import { Stamp } from 'lucide-react';
import { Fragment, useEffect, useRef, useState } from 'react';
import { cn, EmptyState, formatAgo, Notice } from '@halfdesk/ui';
import { runTitle, startedByLabel } from '@/suites/describe';
import { DecidedGate, GateCard } from '@/suites/gate-card';
import { ReviewCard } from '@/suites/review-card';
import { SafetyCard } from '@/suites/safety-card';

/** A gate the sheet should open on: the frame asked (`approvals.show`). */
export interface ApprovalFocus {
  runId: RunId;
  stepId: string;
  /** When it was asked, so asking again for the same gate scrolls to it again. */
  at: number;
}

type Item = { run: RunInfo; gate: GateState };
const keyOf = (runId: string, stepId: string) => `${runId}:${stepId}`;

/** Every gate waiting across the suite's runs (D12: runs may overlap), newest run first. */
export function pendingGates(runs: RunInfo[] | null): Item[] {
  return (runs ?? []).filter((run) => run.status === 'waiting').flatMap((run) => run.gates.filter((gate) => gate.state === 'pending').map((gate) => ({ run, gate })));
}

/**
 * The approval sheet of a Created suite (M5b D11): the "Safety settings changed" card when there is one, the chat
 * changes waiting for Keep or Discard (with Preview for a dashboard change), then every pending gate across the
 * suite's runs, each the run card's own gate card. A click here is the user's decision; the
 * dashboard's run panel opens this sheet on a gate with its Review (`approvals.show`).
 * The gate it opens on comes first and is marked, but never gets keyboard focus on its buttons: the dashboard chooses
 * when the sheet opens, and a key the user meant for the dashboard mustn't approve anything. A gate decided here folds
 * to one line in its place, so the list doesn't jump under the pointer.
 */
export function ApprovalsSheet({
  suite,
  runs,
  reviews,
  onRun,
  focus,
  safetyChanges,
  onSafety,
  onSuite,
}: {
  suite: SuiteDetail;
  runs: RunInfo[] | null;
  /** Chat changes waiting for Keep or Discard; one decided here leaves with the next list. */
  reviews: PendingReview[];
  onRun: (run: RunInfo) => void;
  focus: ApprovalFocus | null;
  safetyChanges: SafetyChange[];
  onSafety: (state: SafetyState) => void;
  /** M6d: "Approve all future runs" turned the suite's setting on. */
  onSuite: (suite: SuiteDetail) => void;
}) {
  const pending = pendingGates(runs);
  const [settled, setSettled] = useState<Record<string, Item>>({});
  const slots = useRef<string[]>([]);
  const [marked, setMarked] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const now = Date.now();

  // Display order: the focused gate first, then the order gates arrived in; a decided gate keeps its slot.
  const byKey = new Map<string, Item>();
  for (const item of Object.values(settled)) byKey.set(keyOf(item.run.id, item.gate.stepId), item);
  for (const item of pending) byKey.set(keyOf(item.run.id, item.gate.stepId), item);
  const focusKey = focus ? keyOf(focus.runId, focus.stepId) : null;
  let order = slots.current.filter((key) => byKey.has(key));
  for (const item of pending) {
    const key = keyOf(item.run.id, item.gate.stepId);
    if (!order.includes(key)) order.push(key);
  }
  if (focusKey && order.includes(focusKey)) order = [focusKey, ...order.filter((key) => key !== focusKey)];
  slots.current = order;

  // The gate asked about was answered elsewhere (or its run ended) before the sheet opened: say so. One decided here
  // folds in place instead.
  const missing = focusKey !== null && runs !== null && !byKey.has(focusKey);

  useEffect(() => {
    if (!focus) return;
    const key = keyOf(focus.runId, focus.stepId);
    setMarked(key);
    const target = list.current?.querySelector<HTMLElement>(`[data-gate="${CSS.escape(key)}"]`);
    // Scroll the sheet only: scrollIntoView would also move the window's own layout.
    const scroller = list.current?.parentElement;
    if (target && scroller) scroller.scrollTop += target.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 16;
    // The card's group takes focus, not its Approve button.
    target?.focus({ preventScroll: true });
  }, [focus]);

  const decided = (item: Item, next: RunInfo) => {
    const gate = next.gates.find((g) => g.stepId === item.gate.stepId) ?? item.gate;
    setSettled((current) => ({ ...current, [keyOf(item.run.id, item.gate.stepId)]: { run: next, gate } }));
    setMarked(null);
    onRun(next);
  };

  const empty = order.length === 0 && safetyChanges.length === 0 && reviews.length === 0;
  // Step questions and the script cards are answered on the dashboard itself; the sheet only counts them.
  const openRequests = (runs ?? []).reduce((total, run) => total + run.requests.length, 0);
  // The gate the dashboard asked about leads, above the safety card, so the sheet opens on it without scrolling. It
  // stays there while the sheet is open (not tied to the mark), so nothing moves under the pointer.
  const leading = focusKey !== null && order[0] === focusKey;
  const safetyCard = safetyChanges.length > 0 && (
    <SafetyCard suiteId={suite.id} changes={safetyChanges} folder={suite.folder} onState={onSafety} />
  );

  return (
    <div ref={list} className="flex flex-col gap-4 px-4 pt-4 pb-8" onPointerDown={() => setMarked(null)}>
      {missing && <Notice>That approval was already answered, or its run ended.</Notice>}
      {suite.settings.autoApprove && (
        <Notice icon={Stamp}>Approve all future runs is on: every new run of {suite.name} approves its gates itself, paying, publishing, sending and deleting included. Change it in Settings.</Notice>
      )}
      {!leading && safetyCard}
      {reviews.map((review) => (
        <ReviewCard key={review.id} review={review} variant="chat" />
      ))}
      {empty ? (
        <EmptyState icon={Stamp} title={openRequests > 0 ? 'No gates wait for you' : 'Nothing waits for you'} className="px-2">
          {openRequests > 0
            ? `${openRequests === 1 ? 'One agent asks' : `${openRequests} agents ask`} a question or before running something; answer on the dashboard.`
            : 'Gates and chat changes that need your click show here, from every run of this suite. The dashboard’s approve buttons open this sheet.'}
        </EmptyState>
      ) : (
        order.map((key, index) => {
          const item = byKey.get(key)!;
          const live = pending.find((p) => keyOf(p.run.id, p.gate.stepId) === key);
          const title = runTitle(item.run, suite.workflows);
          const starter = startedByLabel(item.run.startedBy);
          const step = item.run.steps.find((s) => s.id === item.gate.stepId);
          return (
            <Fragment key={key}>
              <div
                data-gate={key}
                tabIndex={-1}
                aria-label={`Run ${item.run.number}`}
                // The ring sits 8px out from the run line and the card (padding paid back by the margin, so nothing moves).
                className={cn('-m-2 flex min-w-0 flex-col gap-1.5 rounded-lg p-2', marked === key ? 'outline-2 outline-focus' : 'outline-none')}
              >
                <p className="flex min-w-0 items-baseline gap-1.5 text-caption text-fg-tertiary">
                  <span className="shrink-0 font-medium text-fg-secondary tabular-nums">Run {item.run.number}</span>
                  <span className="min-w-0 truncate" title={title?.text}>
                    {[title?.text, starter && `started ${starter}`, formatAgo(item.run.startedAt, now)].filter(Boolean).join(' · ')}
                  </span>
                </p>
                {live ? (
                  <GateCard
                    run={live.run}
                    gate={live.gate}
                    stepTitle={step?.title ?? live.gate.stepId}
                    approveAll={suite.settings.autoApprove ? undefined : { suite, onSuite }}
                    onDecided={(next) => decided(live, next)}
                  />
                ) : (
                  <DecidedGate gate={item.gate} now={now} />
                )}
              </div>
              {leading && index === 0 && safetyCard}
            </Fragment>
          );
        })
      )}
    </div>
  );
}
