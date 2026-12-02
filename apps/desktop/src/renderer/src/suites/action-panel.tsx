import type { SuiteDetail, RunId, RunInfo } from '@halfdesk/types';
import { Settings2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Skeleton } from '@halfdesk/ui';
import { Button } from '@halfdesk/ui';
import { Notice } from '@halfdesk/ui';
import { StatusDot } from '@halfdesk/ui';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@halfdesk/ui';
import { Tooltip, TooltipContent, TooltipTrigger } from '@halfdesk/ui';
import { formatCount } from '@halfdesk/ui';
import { cn } from '@halfdesk/ui';
import { dataCollections } from './data-collections';
import { DataTab } from './data-tab';
import { isActive, isHeld } from './describe';
import { initialDraft, validate, type Draft } from './inputs';
import { SuiteProblems } from './suite-problems';
import { SuiteSettings } from './suite-settings';
import { RunCard } from './run-card';
import { RunFeedback } from './run-feedback';
import { RunForm } from './run-form';
import { RunHistory } from './run-history';
import { RunOutputs } from './run-outputs';
import { SafetyCard, useSafety } from './safety-card';
import { SetupGate, SetupTab, useSuiteSetup } from './setup-tab';
import { TaskTab } from './task-tab';
import { UndoRun } from './undo-run';
import { useEstimate, useRuns } from './use-runs';
import { LearningNotices, useLearning } from './learning';
import { RunOutcome } from './run-outcome';
import { PendingReviews } from './review-card';
import { RunTabSchedules } from '@/schedules/suite-schedules';
import { isMissing } from '@/onboarding/describe';
import { takeConnectRequest, takeRunRequest } from '@/onboarding/requests';
import { takeSuiteSettings } from '@/lib/navigate';

type Tab = 'run' | 'task' | 'data' | 'history' | 'setup' | 'settings';

/** Waiting for the user's click: a gate, a permission or a question. A run held for a plan limit waits for nobody. */
const waitsForYou = (run: RunInfo) => run.status === 'waiting' && !isHeld(run);

const isTyping = (target: Element | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

/**
 * The 360px panel beside a suite's chat. Run holds the one primary action (Run, or a gate's Approve while one
 * waits), the current run, its outputs and feedback. Task starts an ad-hoc task, Data shows the suite's record
 * collections (M5b), and History and Settings sit behind tabs, so the panel stays calm. The form's values (per
 * workflow) and the picked run live here, above the tabs, so switching tabs keeps them. A suite that asks for keys or
 * setup fields gets a Setup tab, shown first while something required is missing (M4); Run waits for it.
 * What waits for the user comes first on Run, above the form: changed safety settings, then the shown run once it
 * waits (its gate, permission or question cards) until it ends, or a line that shows the run that does. The footer
 * sits under every tab: "Create dashboard" (M5).
 */
export function ActionPanel({
  suite,
  onSuite,
  onRemoved,
  footer,
}: {
  suite: SuiteDetail;
  onSuite: (suite: SuiteDetail) => void;
  onRemoved: () => void;
  footer?: ReactNode;
}) {
  const { runs, error, retry, put } = useRuns(suite.id);
  const setup = useSuiteSetup(suite, onSuite);
  const safety = useSafety(suite.id);
  const learning = useLearning(suite.id);
  // Connect asked for from elsewhere (the review after Accept), or a run to start once Connect was done there.
  const [asked] = useState(() => takeConnectRequest(suite.id));
  const [runRequest, setRunRequest] = useState<{ fromKeyboard: boolean } | null>(() => (takeRunRequest(suite.id) ? { fromKeyboard: false } : null));
  // The AI Suites list's row menu asks for Settings; otherwise Setup while something's missing, else Run.
  const [tab, setTab] = useState<Tab>(() => (takeSuiteSettings(suite.id) ? 'settings' : (suite.needsSetup || asked) && setup.enabled ? 'setup' : 'run'));
  // Which Connect row to focus, and why it opened: a refused run lands on the first missing row.
  const [connectFocus, setConnectFocus] = useState<{ id: string | null; seq: number } | null>(asked ? { id: asked.focus, seq: 1 } : null);
  const [connectReason, setConnectReason] = useState<string | null>(asked?.reason ?? null);
  const [picked, setPicked] = useState<RunId | null>(null);
  const workflows = suite.workflows ?? [];
  const [workflowId, setWorkflowId] = useState(workflows[0]?.id ?? null);
  const workflow = workflows.find((w) => w.id === workflowId) ?? workflows[0] ?? null;
  const fields = workflow?.inputs ?? suite.inputs;
  const draftKey = workflow?.id ?? '';
  // Each workflow keeps its own values: field ids such as `url` mean different things in different workflows.
  const [edits, setEdits] = useState<Record<string, Draft>>({});
  const draft = useMemo(() => ({ ...initialDraft(fields), ...edits[draftKey] }), [fields, edits, draftKey]);
  // A run picked or started from the keyboard swaps in at once (DESIGN.md: keyboard actions don't animate).
  const [instantSwap, setInstantSwap] = useState(false);
  const [expanded, setExpanded] = useState<boolean | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [dataOpened, setDataOpened] = useState(false);
  const show = (next: Tab) => {
    setTab(next);
    if (next === 'data') setDataOpened(true);
    scroller.current?.scrollTo({ top: 0 });
  };

  const requirementsMissing = setup.requirements.items?.some(isMissing) ?? false;
  const refused = useCallback(() => {
    setConnectReason('The run didn’t start, and nothing was spent. Connect what’s marked, or set it to Run without it, then run it again.');
    setConnectFocus((current) => ({ id: null, seq: (current?.seq ?? 0) + 1 }));
    void setup.requirements.refresh();
    if (setup.enabled) show('setup');
  }, [setup.enabled, setup.requirements.refresh]);
  const runFromConnect = (fromKeyboard: boolean) => {
    setConnectReason(null);
    show('run');
    setRunRequest({ fromKeyboard });
  };

  const latest = runs?.[0] ?? null;
  const shown = runs?.find((run) => run.id === picked) ?? latest;
  // Runs may overlap (D12): any of them can be going, or waiting for the user.
  const active = runs?.find(isActive) ?? null;
  const waiting = runs?.filter(waitsForYou) ?? [];
  const alsoWaiting = waiting.filter((run) => run.id !== shown?.id);
  const needsYou = waiting.length > 0 || safety.changes.length > 0;
  // The shown run comes above the form once it waits for you, and stays there while it goes on (a second gate doesn't
  // move it again), so it moves back under the form once, when it ends.
  const [firstId, setFirstId] = useState<RunId | null>(null);
  const first = shown && isActive(shown) && (waitsForYou(shown) || shown.id === firstId) ? shown.id : null;
  if (first !== firstId) setFirstId(first);
  const shownFirst = first !== null;

  // Something new waits for you (a run at a gate or a question, or changed safety settings): it shows at the top of
  // Run, so bring the top into view if the panel is scrolled down, unless you're typing in it.
  const needs = [...waiting.map((run) => run.id), ...(safety.changes.length > 0 ? ['safety'] : [])];
  const seenNeeds = useRef<Set<string> | null>(null);
  useEffect(() => {
    const before = seenNeeds.current;
    seenNeeds.current = new Set(needs);
    const node = scroller.current;
    if (!before || !needs.some((key) => !before.has(key)) || tab !== 'run' || !node || node.scrollTop === 0) return;
    if (node.contains(document.activeElement) && isTyping(document.activeElement)) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    node.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
  }, [needs.join()]);
  // Estimates change when a run finishes or the agent changes.
  const version = `${runs?.filter((run) => !isActive(run)).length ?? 0}-${suite.settings.agentId}-${suite.workflows.length}`;
  const estimates = useEstimate(suite.id, version);
  const broken = suite.problems.length > 0;
  const hasData = dataCollections(suite.declares).length > 0;
  // Six tabs don't fit 360px at the usual padding: they tighten, and Settings becomes its icon.
  const crowded = 4 + (hasData ? 1 : 0) + (setup.enabled ? 1 : 0) >= 5;
  const trigger = cn('h-7', crowded && 'px-2');
  // The form starts open until the suite has run, or when a field has no usable default.
  const open = expanded ?? (runs !== null && (runs.length === 0 || Object.keys(validate(fields, draft)).length > 0));

  const started = (run: RunInfo, fromKeyboard: boolean) => {
    put(run);
    setPicked(null);
    setInstantSwap(fromKeyboard);
  };
  const pick = (run: RunInfo, fromKeyboard: boolean) => {
    setPicked(run.id === latest?.id ? null : run.id);
    setInstantSwap(fromKeyboard);
    show('run');
  };

  // "Run 7 is waiting for you": the way to a waiting run that isn't the one shown.
  const waitingLine = (too: boolean) =>
    alsoWaiting.length > 0 && (
      <p className="flex items-center justify-between gap-3 text-caption text-fg-secondary tabular-nums">
        <span className="flex min-w-0 items-center gap-2">
          <StatusDot tone="waiting" />
          <span className="min-w-0 truncate">
            {alsoWaiting.length === 1
              ? `Run ${alsoWaiting[0]!.number} is waiting for you${too ? ' too' : ''}.`
              : `${formatCount(alsoWaiting.length)} ${too ? 'more ' : ''}runs are waiting for you.`}
          </span>
        </span>
        <button type="button" onClick={(event) => pick(alsoWaiting[0]!, event.detail === 0)} className="shrink-0 text-fg underline underline-offset-2">
          Show run {alsoWaiting[0]!.number}
        </button>
      </p>
    );

  const runBlock = shown && (
    <div className={cn('flex flex-col gap-6', shownFirst ? 'border-b border-border pb-6' : 'border-t border-border pt-5')}>
      {(shown !== latest || (shownFirst && alsoWaiting.length > 0)) && (
        <div className="-mb-3 flex flex-col gap-1">
          {shown !== latest && (
            <p className="flex items-center justify-between gap-3 text-caption text-fg-tertiary">
              An earlier run, from history.
              <button type="button" onClick={() => setPicked(null)} className="shrink-0 text-fg underline underline-offset-2">
                Show run {latest?.number}
              </button>
            </p>
          )}
          {shownFirst && waitingLine(true)}
        </div>
      )}
      {/* A different run fades in, so picking one from history reads as a swap, not a jump. So does the run moving above
          the form when it starts to wait, and back under it when it ends. */}
      <div
        key={shown.id}
        className={cn('flex flex-col gap-6', !instantSwap && 'transition-opacity duration-180 ease-out starting:opacity-0 motion-reduce:duration-120')}
      >
        <RunCard runId={shown.id} variant="panel" initial={shown} workflows={suite.workflows ?? null} />
        <RunOutputs run={shown} folder={suite.folder} />
        {!isActive(shown) && <RunFeedback run={shown} onRun={put} learning={learning.jobs.filter((job) => job.runId === shown.id)} />}
        {!isActive(shown) && <RunOutcome run={shown} fields={suite.declares.outcomes ?? []} onRun={put} />}
        {/* Undo, or why not (M6e QA): any run can be the one to undo, so it shows on the run picked from history too. */}
        {!isActive(shown) && <UndoRun className="border-t border-border pt-4" suiteId={suite.id} run={shown} runs={runs} onUndone={put} onShow={pick} />}
      </div>
    </div>
  );

  return (
    <Tabs value={tab} onValueChange={(next) => show(next as Tab)} className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-11 shrink-0 items-center border-b border-border px-3">
        <TabsList aria-label="Suite" className={cn(crowded && 'gap-0.5')}>
          <TabsTrigger value="run" className={trigger}>
            Run
            {needsYou && tab !== 'run' && (
              <>
                <StatusDot tone="waiting" />
                <span className="sr-only">(waiting for you)</span>
              </>
            )}
          </TabsTrigger>
          <TabsTrigger value="task" className={trigger}>
            Task
          </TabsTrigger>
          {hasData && (
            <TabsTrigger value="data" className={trigger}>
              Data
            </TabsTrigger>
          )}
          <TabsTrigger value="history" className={trigger}>
            History
            {runs && runs.length > 0 && <span className="text-caption text-fg-tertiary tabular-nums">{formatCount(runs.length)}</span>}
          </TabsTrigger>
          {setup.enabled && (
            <TabsTrigger value="setup" className={trigger}>
              Setup
              {(suite.needsSetup || requirementsMissing) && tab !== 'setup' && (
                <>
                  <StatusDot tone="waiting" />
                  <span className="sr-only">(needs you)</span>
                </>
              )}
            </TabsTrigger>
          )}
          {crowded ? (
            // The tooltip wraps the icon, not the tab: its trigger would overwrite the tab's own `data-state`.
            <TabsTrigger value="settings" aria-label="Settings" className={cn(trigger, 'w-7 justify-center px-0')}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="flex size-7 items-center justify-center">
                    <Settings2 strokeWidth={1.75} aria-hidden />
                  </span>
                </TooltipTrigger>
                <TooltipContent side="bottom">Settings</TooltipContent>
              </Tooltip>
            </TabsTrigger>
          ) : (
            <TabsTrigger value="settings" className={trigger}>
              Settings
            </TabsTrigger>
          )}
        </TabsList>
      </div>

      <div className="relative flex min-h-0 flex-1 flex-col">
      {/* The learning loop's notices float over the bottom of the panel, so nothing under them moves (M6). */}
      <div aria-live="polite" className="pointer-events-none absolute inset-x-3 bottom-3 z-10 flex flex-col gap-2">
        <LearningNotices suiteId={suite.id} learning={learning} working={false} />
      </div>
      <div ref={scroller} className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
        {/* Kept mounted on the other tabs, so R starts a run from anywhere in the panel. */}
        <TabsContent value="run" forceMount className="outline-none data-[state=inactive]:hidden">
          <div className="flex flex-col gap-6 px-4 pt-4 pb-8">
            {safety.changes.length > 0 && (
              <SafetyCard suiteId={suite.id} changes={safety.changes} folder={suite.folder} onState={safety.setState} />
            )}
            {shownFirst ? runBlock : waitingLine(false)}
            {broken ? (
              <SuiteProblems suite={suite} onSuite={onSuite} />
            ) : suite.needsSetup ? (
              <SetupGate setup={setup.setup} items={setup.requirements.items} onShowSetup={() => show('setup')} />
            ) : runs === null && !error ? (
              // Whether the inputs start open depends on the runs, so wait for them rather than flip the form.
              <div aria-hidden className="flex flex-col gap-3">
                <Skeleton className="h-8 w-full" />
                <div className="flex items-start justify-between gap-3">
                  <div className="flex flex-col gap-1.5 pt-0.5">
                    <Skeleton className="h-3.5 w-40" />
                    <Skeleton className="h-3 w-28" />
                  </div>
                  <Skeleton className="h-8 w-16" />
                </div>
              </div>
            ) : (
              <RunForm
                suite={suite}
                workflow={workflow}
                onWorkflow={(id) => {
                  setWorkflowId(id);
                  // The next workflow's fields decide afresh whether the inputs open.
                  setExpanded(null);
                }}
                draft={draft}
                onDraft={(next) => setEdits((current) => ({ ...current, [draftKey]: next }))}
                onShow={() => show('run')}
                expanded={open}
                onExpanded={setExpanded}
                activeRun={active}
                estimates={estimates}
                onStarted={started}
                runRequest={runRequest}
                onRunHandled={() => setRunRequest(null)}
                onRequirementsMissing={setup.enabled ? refused : undefined}
              />
            )}

            {!broken && <RunTabSchedules suite={suite} runs={runs} />}

            {runs === null ? (
              error ? (
                <Notice tone="failed" action={<Button size="sm" onClick={retry}>Try again</Button>}>
                  Couldn't load the runs: {error}
                </Notice>
              ) : (
                <div aria-hidden className="flex flex-col gap-2 border-t border-border pt-5">
                  <Skeleton className="h-5 w-20" />
                  <Skeleton className="h-3.5 w-44" />
                </div>
              )
            ) : shown ? (
              !shownFirst && runBlock
            ) : (
              !broken && (
                <p className="border-t border-border pt-4 text-caption text-fg-tertiary">
                  No runs yet. Each run shows here with its agents, approvals and outputs.
                </p>
              )
            )}
          </div>
        </TabsContent>

        {/* Kept mounted, so a half-written instruction survives a look at another tab. */}
        <TabsContent value="task" forceMount className="outline-none data-[state=inactive]:hidden">
          <TaskTab
            suite={suite}
            active={tab === 'task'}
            onStarted={(run, fromKeyboard) => {
              started(run, fromKeyboard);
              show('run');
            }}
            onRequirementsMissing={setup.enabled ? refused : undefined}
          />
        </TabsContent>

        {hasData && (
          // Mounted once opened, then kept, so the picked collection, its pages and an open row survive switching tabs.
          <TabsContent value="data" forceMount={dataOpened || undefined} className="outline-none data-[state=inactive]:hidden">
            <DataTab suite={suite} runs={runs} scroller={scroller} onPickRun={pick} onNewTask={() => show('task')} />
          </TabsContent>
        )}

        <TabsContent value="history" className="outline-none">
          <PendingReviews suiteId={suite.id} preview={false} className="border-b border-border px-4 pt-4 pb-5" />
          {runs ? (
            <RunHistory runs={runs} shownId={shown?.id ?? null} workflows={suite.workflows ?? null} onPick={pick} />
          ) : (
            <p className="px-4 py-4 text-caption text-fg-tertiary">{error ? `Couldn't load the runs: ${error}` : 'Loading runs'}</p>
          )}
        </TabsContent>

        {setup.enabled && (
          <TabsContent value="setup" className="outline-none">
            <SetupTab suite={suite} state={setup} onRun={runFromConnect} focus={connectFocus} reason={connectReason} />
          </TabsContent>
        )}

        <TabsContent value="settings" className="outline-none">
          <SuiteSettings suite={suite} running={active !== null} onSuite={onSuite} onRemoved={onRemoved} />
        </TabsContent>
      </div>
      </div>
      {footer}
    </Tabs>
  );
}
