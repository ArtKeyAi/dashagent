import type { PipelineDetail, RunId, RunInfo } from '@dashagent/types';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { Skeleton } from '@dashagent/ui';
import { Button } from '@dashagent/ui';
import { Notice } from '@dashagent/ui';
import { StatusDot } from '@dashagent/ui';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@dashagent/ui';
import { formatCount } from '@dashagent/ui';
import { cn } from '@dashagent/ui';
import { isActive } from './describe';
import { initialDraft, validate, type Draft } from './inputs';
import { PipelineProblems } from './pipeline-problems';
import { PipelineSettings } from './pipeline-settings';
import { RunCard } from './run-card';
import { RunFeedback } from './run-feedback';
import { RunForm } from './run-form';
import { RunHistory } from './run-history';
import { RunOutputs } from './run-outputs';
import { SetupGate, SetupTab, usePipelineSetup } from './setup-tab';
import { UndoRun } from './undo-run';
import { useEstimate, useRuns } from './use-runs';

type Tab = 'run' | 'history' | 'setup' | 'settings';

/**
 * The 360px panel beside a pipeline's chat. Run holds the one primary action (Run, or a gate's Approve while one
 * waits), the current run, its outputs and feedback. History and Settings sit behind tabs, so the panel stays calm.
 * The form's values and the picked run live here, above the tabs, so switching tabs keeps them. A pipeline that asks
 * for keys or setup fields gets a Setup tab, shown first while something required is missing (M4); Run waits for it.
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
  const [tab, setTab] = useState<Tab>(pipeline.needsSetup && setup.enabled ? 'setup' : 'run');
  const [picked, setPicked] = useState<RunId | null>(null);
  const [edits, setEdits] = useState<Draft>({});
  const draft = useMemo(() => ({ ...initialDraft(pipeline.inputs), ...edits }), [pipeline.inputs, edits]);
  // A run picked or started from the keyboard swaps in at once (DESIGN.md: keyboard actions don't animate).
  const [instantSwap, setInstantSwap] = useState(false);
  const [expanded, setExpanded] = useState<boolean | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const show = (next: Tab) => {
    setTab(next);
    scroller.current?.scrollTo({ top: 0 });
  };

  const latest = runs?.[0] ?? null;
  const shown = runs?.find((run) => run.id === picked) ?? latest;
  const active = latest && isActive(latest) ? latest : null;
  // Estimates change when a run finishes or the agent changes.
  const version = `${runs?.filter((run) => !isActive(run)).length ?? 0}-${pipeline.settings.agentId}-${pipeline.steps.length}`;
  const estimates = useEstimate(pipeline.id, version);
  const broken = pipeline.problems.length > 0;
  // The form starts open until the pipeline has run, or when a field has no usable default.
  const open =
    expanded ?? (runs !== null && (runs.length === 0 || Object.keys(validate(pipeline.inputs, draft)).length > 0));

  const started = (run: RunInfo, fromKeyboard: boolean) => {
    put(run);
    setPicked(null);
    setInstantSwap(fromKeyboard);
  };

  return (
    <Tabs value={tab} onValueChange={(next) => show(next as Tab)} className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-11 shrink-0 items-center border-b border-border px-3">
        <TabsList aria-label="Pipeline">
          <TabsTrigger value="run" className="h-7">
            Run
            {latest?.status === 'waiting' && tab !== 'run' && (
              <>
                <StatusDot tone="waiting" />
                <span className="sr-only">(waiting for you)</span>
              </>
            )}
          </TabsTrigger>
          <TabsTrigger value="history" className="h-7">
            History
            {runs && runs.length > 0 && <span className="text-caption text-fg-tertiary tabular-nums">{formatCount(runs.length)}</span>}
          </TabsTrigger>
          {setup.enabled && (
            <TabsTrigger value="setup" className="h-7">
              Setup
              {pipeline.needsSetup && tab !== 'setup' && (
                <>
                  <StatusDot tone="waiting" />
                  <span className="sr-only">(needs you)</span>
                </>
              )}
            </TabsTrigger>
          )}
          <TabsTrigger value="settings" className="h-7">
            Settings
          </TabsTrigger>
        </TabsList>
      </div>

      <div ref={scroller} className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
        {/* Kept mounted on the other tabs, so R starts a run from anywhere in the panel. */}
        <TabsContent value="run" forceMount className="outline-none data-[state=inactive]:hidden">
          <div className="flex flex-col gap-6 px-4 pt-4 pb-8">
            {broken ? (
              <PipelineProblems pipeline={pipeline} onPipeline={onPipeline} />
            ) : pipeline.needsSetup ? (
              <SetupGate setup={setup.setup} onShowSetup={() => show('setup')} />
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
                draft={draft}
                onDraft={setEdits}
                onShow={() => show('run')}
                expanded={open}
                onExpanded={setExpanded}
                activeRun={active}
                estimates={estimates}
                onStarted={started}
              />
            )}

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
                {shown !== latest && (
                  <p className="-mb-3 flex items-center justify-between gap-3 text-caption text-fg-tertiary">
                    An earlier run, from history.
                    <button type="button" onClick={() => setPicked(null)} className="text-fg underline underline-offset-2">
                      Show run {latest?.number}
                    </button>
                  </p>
                )}
                {/* A different run fades in, so picking one from history reads as a swap, not a jump. */}
                <div
                  key={shown.id}
                  className={cn(
                    'flex flex-col gap-6',
                    !instantSwap && 'transition-opacity duration-180 ease-out starting:opacity-0 motion-reduce:duration-120',
                  )}
                >
                  <RunCard runId={shown.id} variant="panel" initial={shown} />
                  <RunOutputs run={shown} folder={pipeline.folder} />
                  {!isActive(shown) && <RunFeedback run={shown} onRun={put} />}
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

        <TabsContent value="history" className="outline-none">
          {runs ? (
            <RunHistory
              runs={runs}
              shownId={shown?.id ?? null}
              onPick={(run, fromKeyboard) => {
                setPicked(run.id === latest?.id ? null : run.id);
                setInstantSwap(fromKeyboard);
                show('run');
              }}
            />
          ) : (
            <p className="px-4 py-4 text-caption text-fg-tertiary">{error ? `Couldn't load the runs: ${error}` : 'Loading runs'}</p>
          )}
        </TabsContent>

        {setup.enabled && (
          <TabsContent value="setup" className="outline-none">
            <SetupTab pipeline={pipeline} state={setup} />
          </TabsContent>
        )}

        <TabsContent value="settings" className="outline-none">
          <PipelineSettings pipeline={pipeline} running={active !== null} onPipeline={onPipeline} onRemoved={onRemoved} />
        </TabsContent>
      </div>
      {footer}
    </Tabs>
  );
}
