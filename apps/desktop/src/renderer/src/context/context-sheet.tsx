import type { PipelineDetail, StepContextSummary } from '@dashagent/types';
import { Bot, ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Badge, Button, cn, Notice, Skeleton, Tabs, TabsContent, TabsList, TabsTrigger } from '@dashagent/ui';
import { openAppPage } from '@/lib/navigate';
import { ContextEditor } from './context-editor';
import { stepBadge } from './describe';
import { useStepSummaries } from './use-context';

type View = { agent: string | null; direction: 'forward' | 'back'; instant: boolean };

interface StepRow {
  agent: string;
  description: string | null;
  /** Context kept for a subagent the pipeline no longer has. */
  gone: boolean;
}

/**
 * A pipeline's context, in its dashboard's side panel (More → Context): the whole pipeline's, then each subagent's.
 * A step opens in place of the list, as a row opens in the Data tab: forward settles in from 8px right, back from 8px
 * left, instantly from the keyboard.
 */
export function PipelineContextSheet({ pipeline }: { pipeline: PipelineDetail }) {
  const [tab, setTab] = useState<'pipeline' | 'steps'>('pipeline');
  const [view, setView] = useState<View>({ agent: null, direction: 'forward', instant: false });
  const { steps, error, reload } = useStepSummaries(pipeline.id);
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const backFrom = useRef<string | null>(null);

  // The panel scrolls as one (its parent), so each tab and each step starts at its top, not where the last one was.
  const toTop = () => rootRef.current?.parentElement?.scrollTo({ top: 0 });

  const rows: StepRow[] = pipeline.agents.map((agent) => ({ agent: agent.name, description: agent.description, gone: false }));
  for (const summary of steps ?? []) {
    if (!rows.some((row) => row.agent === summary.agent)) rows.push({ agent: summary.agent, description: null, gone: true });
  }
  const open = rows.find((row) => row.agent === view.agent) ?? null;

  // Back on the list, the step that was open keeps the focus.
  useEffect(() => {
    toTop();
    if (view.agent !== null || !backFrom.current) return;
    listRef.current?.querySelector<HTMLElement>(`[data-agent="${CSS.escape(backFrom.current)}"]`)?.focus();
    backFrom.current = null;
  }, [view.agent]);

  return (
    <Tabs
      ref={rootRef}
      value={tab}
      onValueChange={(value) => {
        setTab(value as 'pipeline' | 'steps');
        toTop();
      }}
      className="flex min-h-full flex-col"
    >
      <div className="sticky top-0 z-10 border-b border-border bg-bg px-4 py-2">
        <TabsList aria-label="Context for">
          <TabsTrigger value="pipeline">Whole pipeline</TabsTrigger>
          <TabsTrigger value="steps">Steps</TabsTrigger>
        </TabsList>
      </div>

      <TabsContent value="pipeline" className="px-4 pt-4 pb-10 outline-none">
        <p className="mb-6 text-caption text-fg-secondary [overflow-wrap:anywhere]">
          Every step, task and chat of this pipeline gets this, on top of the{' '}
          <button type="button" className="text-fg underline underline-offset-2 hover:text-fg-secondary" onClick={() => openAppPage('context')}>
            app-wide context
          </button>
          .
        </p>
        <ContextEditor scope={{ kind: 'pipeline', pipelineId: pipeline.id }} />
      </TabsContent>

      <TabsContent value="steps" className="outline-none">
        <div
          key={view.agent ?? ''}
          className={cn(
            'min-w-0',
            !view.instant &&
              'transition-[opacity,transform] duration-180 ease-out starting:opacity-0 motion-reduce:transition-opacity motion-reduce:duration-120 motion-reduce:starting:translate-x-0',
            !view.instant && (view.direction === 'forward' ? 'starting:translate-x-2' : 'starting:-translate-x-2'),
          )}
        >
          {open ? (
            <StepView
              pipeline={pipeline}
              row={open}
              onBack={(instant) => {
                backFrom.current = open.agent;
                setView({ agent: null, direction: 'back', instant });
              }}
            />
          ) : (
            <div ref={listRef} className="px-4 pt-4 pb-10">
              <p className="mb-3 text-caption text-fg-secondary">Context for one subagent only, in whatever workflow or task runs it.</p>
              <StepList rows={rows} steps={steps} error={error} onRetry={reload} onOpen={(agent, instant) => setView({ agent, direction: 'forward', instant })} />
            </div>
          )}
        </div>
      </TabsContent>
    </Tabs>
  );
}

function StepList({
  rows,
  steps,
  error,
  onRetry,
  onOpen,
}: {
  rows: StepRow[];
  steps: StepContextSummary[] | null;
  error: string | null;
  onRetry: () => void;
  onOpen: (agent: string, instant: boolean) => void;
}) {
  if (rows.length === 0) {
    return (
      <div className="flex flex-col items-center rounded-md border border-border px-4 py-6 text-center">
        <Bot className="size-5 text-fg-tertiary" strokeWidth={1.75} aria-hidden />
        <p className="mt-3 text-body font-medium text-fg">No subagents</p>
        <p className="mt-1 text-body text-balance text-fg-secondary">
          This pipeline’s work runs in one agent, so the whole pipeline’s context covers it. Add a subagent in Edit pipeline to give it its own.
        </p>
      </div>
    );
  }
  return (
    <>
      {error && !steps && (
        <Notice
          tone="failed"
          className="mb-3"
          action={
            <Button size="sm" onClick={onRetry}>
              Try again
            </Button>
          }
        >
          Couldn’t read which steps have context: {error}
        </Notice>
      )}
      <ul className="-mx-2 flex flex-col">
        {rows.map((row) => {
          const summary = steps?.find((each) => each.agent === row.agent);
          const badge = stepBadge(summary);
          return (
            <li key={row.agent}>
              <button
                type="button"
                data-agent={row.agent}
                className="flex w-full min-w-0 items-center gap-2.5 rounded-sm px-2 py-1.5 text-left hover:bg-bg-muted"
                onClick={(event) => onOpen(row.agent, event.detail === 0)}
              >
                <Bot className="size-4 shrink-0 text-fg-tertiary" strokeWidth={1.75} aria-hidden />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-body text-fg">{row.agent}</span>
                  {(row.description || row.gone) && (
                    <span className="truncate text-caption text-fg-tertiary">{row.gone ? 'No longer in this pipeline' : row.description}</span>
                  )}
                </span>
                {steps === null && !error ? <Skeleton className="h-5 w-14" /> : badge && <Badge className="tabular-nums">{badge}</Badge>}
                <ChevronRight className="size-4 shrink-0 text-fg-tertiary" strokeWidth={1.75} aria-hidden />
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function StepView({ pipeline, row, onBack }: { pipeline: PipelineDetail; row: StepRow; onBack: (instant: boolean) => void }) {
  const backRef = useRef<HTMLButtonElement>(null);
  useEffect(() => backRef.current?.focus({ preventScroll: true }), []);
  return (
    <div className="px-4 pt-3 pb-10">
      <Button ref={backRef} variant="ghost" size="sm" className="-ml-2" onClick={(event) => onBack(event.detail === 0)}>
        <ChevronLeft strokeWidth={1.75} aria-hidden />
        Steps
      </Button>
      <h3 className="mt-2 truncate text-title-sm text-fg" title={row.agent}>
        {row.agent}
      </h3>
      {row.description && <p className="mt-0.5 line-clamp-2 text-caption text-fg-tertiary [overflow-wrap:anywhere]">{row.description}</p>}
      <p className="mt-3 mb-6 text-caption text-fg-secondary [overflow-wrap:anywhere]">
        {row.gone
          ? `${pipeline.name} has no subagent by this name any more, so nothing gets this. Remove it, or add the subagent back in Edit pipeline.`
          : 'Only this subagent gets this, in whatever workflow or task runs it, on top of the whole pipeline’s and the app-wide context.'}
      </p>
      <ContextEditor scope={{ kind: 'step', pipelineId: pipeline.id, agent: row.agent }} />
    </div>
  );
}
