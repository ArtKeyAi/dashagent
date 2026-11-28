import type { PipelineDetail, RunId, RunInfo } from '@dashagent/types';
import { Settings2 } from 'lucide-react';
import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { Skeleton } from '@dashagent/ui';
import { Button } from '@dashagent/ui';
import { Notice } from '@dashagent/ui';
import { StatusDot } from '@dashagent/ui';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@dashagent/ui';
import { Tooltip, TooltipContent, TooltipTrigger } from '@dashagent/ui';
import { formatCount } from '@dashagent/ui';
import { cn } from '@dashagent/ui';
import { dataCollections } from './data-collections';
import { DataTab } from './data-tab';
import { isActive } from './describe';
import { initialDraft, validate, type Draft } from './inputs';
import { PipelineProblems } from './pipeline-problems';
import { PipelineSettings } from './pipeline-settings';
import { RunCard } from './run-card';
import { RunFeedback } from './run-feedback';
import { RunForm } from './run-form';
import { RunHistory } from './run-history';
import { RunOutputs } from './run-outputs';
import { SafetyCard, useSafety } from './safety-card';
import { SetupGate, SetupTab, usePipelineSetup } from './setup-tab';
import { TaskTab } from './task-tab';
import { UndoRun } from './undo-run';
import { useEstimate, useRuns } from './use-runs';
import { LearningNotices, useLearning } from './learning';
import { RunOutcome } from './run-outcome';
import { PendingReviews } from './review-card';
import { RunTabSchedules } from '@/schedules/pipeline-schedules';
import { isMissing } from '@/onboarding/describe';
import { takeConnectRequest, takeRunRequest } from '@/onboarding/requests';

type Tab = 'run' | 'task' | 'data' | 'history' | 'setup' | 'settings';

/**
 * The 360px panel beside a pipeline's chat. Run holds the one primary action (Run, or a gate's Approve while one
 * waits), the current run, its outputs and feedback. Task starts an ad-hoc task, Data shows the pipeline's record
 * collections (M5b), and History and Settings sit behind tabs, so the panel stays calm. The form's values (per
 * workflow) and the picked run live here, above the tabs, so switching tabs keeps them. A pipeline that asks for keys or
 * setup fields gets a Setup tab, shown first while something required is missing (M4); Run waits for it.
 * The footer sits under every tab: "Create pipeline" (M5).
 */
export function ActionPanel({
  pipeline,
  onPipeline,
  onRemoved,
  footer,
}: {
  pipeline: PipelineDetail;
  onPipeline: (pipeline: PipelineDetail) => void;
  onRemoved: () => void;
  footer?: ReactNode;
}) {
  const { runs, error, retry, put } = useRuns(pipeline.id);
  const setup = usePipelineSetup(pipeline, onPipeline);
  const safety = useSafety(pipeline.id);
  const learning = useLearning(pipeline.id);
  // Connect asked for from elsewhere (the review after Accept), or a run to start once Connect was done there.
  const [asked] = useState(() => takeConnectRequest(pipeline.id));
  const [runRequest, setRunRequest] = useState<{ fromKeyboard: boolean } | null>(() => (takeRunRequest(pipeline.id) ? { fromKeyboard: false } : null));
  const [tab, setTab] = useState<Tab>((pipeline.needsSetup || asked) && setup.enabled ? 'setup' : 'run');
  // Which Connect row to focus, and why it opened: a refused run lands on the first missing row.
  const [connectFocus, setConnectFocus] = useState<{ id: string | null; seq: number } | null>(asked ? { id: asked.focus, seq: 1 } : null);
  const [connectReason, setConnectReason] = useState<string | null>(asked?.reason ?? null);
  const [picked, setPicked] = useState<RunId | null>(null);
  const workflows = pipeline.workflows ?? [];
  const [workflowId, setWorkflowId] = useState(workflows[0]?.id ?? null);
  const workflow = workflows.find((w) => w.id === workflowId) ?? workflows[0] ?? null;
  const fields = workflow?.inputs ?? pipeline.inputs;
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
  const waiting = runs?.filter((run) => run.status === 'waiting') ?? [];
  const alsoWaiting = waiting.filter((run) => run.id !== shown?.id);
  const needsYou = waiting.length > 0 || safety.changes.length > 0;
  // Estimates change when a run finishes or the agent changes.
  const version = `${runs?.filter((run) => !isActive(run)).length ?? 0}-${pipeline.settings.agentId}-${pipeline.steps.length}`;
  const estimates = useEstimate(pipeline.id, version);
  const broken = pipeline.problems.length > 0;
  const hasData = dataCollections(pipeline.declares).length > 0;
  // Six tabs don't fit 360px at the usual padding: they tighten, and Settings becomes its icon.
  const crowded = 4 + (hasData ? 1 : 0) + (setup.enabled ? 1 : 0) >= 5;
  const trigger = cn('h-7', crowded && 'px-2');
  // The form starts open until the pipeline has run, or when a field has no usable default.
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

  return (
    <Tabs value={tab} onValueChange={(next) => show(next as Tab)} className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-11 shrink-0 items-center border-b border-border px-3">
        <TabsList aria-label="Pipeline" className={cn(crowded && 'gap-0.5')}>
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
              {(pipeline.needsSetup || requirementsMissing) && tab !== 'setup' && (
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
        <LearningNotices pipelineId={pipeline.id} learning={learning} working={false} />
      </div>
      <div ref={scroller} className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
        {/* Kept mounted on the other tabs, so R starts a run from anywhere in the panel. */}
        <TabsContent value="run" forceMount className="outline-none data-[state=inactive]:hidden">
          <div className="flex flex-col gap-6 px-4 pt-4 pb-8">
            {safety.changes.length > 0 && (
              <SafetyCard pipelineId={pipeline.id} changes={safety.changes} folder={pipeline.folder} onState={safety.setState} />
            )}
            {broken ? (
              <PipelineProblems pipeline={pipeline} onPipeline={onPipeline} />
            ) : pipeline.needsSetup ? (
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
                pipeline={pipeline}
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

            {!broken && <RunTabSchedules pipeline={pipeline} runs={runs} />}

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
              <div className="flex flex-col gap-6 border-t border-border pt-5">
                {(shown !== latest || alsoWaiting.length > 0) && (
                  <div className="-mb-3 flex flex-col gap-1">
                    {shown !== latest && (
                      <p className="flex items-center justify-between gap-3 text-caption text-fg-tertiary">
                        An earlier run, from history.
                        <button type="button" onClick={() => setPicked(null)} className="shrink-0 text-fg underline underline-offset-2">
                          Show run {latest?.number}
                        </button>
                      </p>
                    )}
                    {alsoWaiting.length > 0 && (
                      <p className="flex items-center justify-between gap-3 text-caption text-fg-secondary tabular-nums">
                        <span className="flex min-w-0 items-center gap-2">
                          <StatusDot tone="waiting" />
                          <span className="min-w-0 truncate">
                            {alsoWaiting.length === 1
                              ? `Run ${alsoWaiting[0]!.number} is waiting for you too.`
                              : `${formatCount(alsoWaiting.length)} more runs are waiting for you.`}
                          </span>
                        </span>
                        <button type="button" onClick={(event) => pick(alsoWaiting[0]!, event.detail === 0)} className="shrink-0 text-fg underline underline-offset-2">
                          Show run {alsoWaiting[0]!.number}
                        </button>
                      </p>
                    )}
                  </div>
                )}
                {/* A different run fades in, so picking one from history reads as a swap, not a jump. */}
                <div
                  key={shown.id}
                  className={cn(
                    'flex flex-col gap-6',
                    !instantSwap && 'transition-opacity duration-180 ease-out starting:opacity-0 motion-reduce:duration-120',
                  )}
                >
                  <RunCard runId={shown.id} variant="panel" initial={shown} workflows={pipeline.workflows ?? null} />
                  <RunOutputs run={shown} folder={pipeline.folder} />
                  {!isActive(shown) && <RunFeedback run={shown} onRun={put} learning={learning.jobs.filter((job) => job.runId === shown.id)} />}
                  {!isActive(shown) && <RunOutcome run={shown} fields={pipeline.declares.outcomes ?? []} onRun={put} />}
                  {shown === latest && shown.canUndo && (
                    <div className="border-t border-border pt-4">
                      <UndoRun pipelineId={pipeline.id} run={shown} onUndone={put} />
                    </div>
                  )}
                </div>
              </div>
            ) : (
              !broken && (
                <p className="border-t border-border pt-4 text-caption text-fg-tertiary">
                  No runs yet. Each run shows its steps, approvals and outputs here, and in the chat.
                </p>
              )
            )}
          </div>
        </TabsContent>

        {/* Kept mounted, so a half-written instruction survives a look at another tab. */}
        <TabsContent value="task" forceMount className="outline-none data-[state=inactive]:hidden">
          <TaskTab
            pipeline={pipeline}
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
            <DataTab pipeline={pipeline} runs={runs} scroller={scroller} onPickRun={pick} onNewTask={() => show('task')} />
          </TabsContent>
        )}

        <TabsContent value="history" className="outline-none">
          <PendingReviews pipelineId={pipeline.id} className="border-b border-border px-4 pt-4 pb-5" />
          {runs ? (
            <RunHistory runs={runs} shownId={shown?.id ?? null} workflows={pipeline.workflows ?? null} onPick={pick} />
          ) : (
            <p className="px-4 py-4 text-caption text-fg-tertiary">{error ? `Couldn't load the runs: ${error}` : 'Loading runs'}</p>
          )}
        </TabsContent>

        {setup.enabled && (
          <TabsContent value="setup" className="outline-none">
            <SetupTab pipeline={pipeline} state={setup} onRun={runFromConnect} focus={connectFocus} reason={connectReason} />
          </TabsContent>
        )}

        <TabsContent value="settings" className="outline-none">
          <PipelineSettings pipeline={pipeline} running={active !== null} onPipeline={onPipeline} onRemoved={onRemoved} />
        </TabsContent>
      </div>
      </div>
      {footer}
    </Tabs>
  );
}
