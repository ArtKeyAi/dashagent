import type { PipelineDetail, PipelineId, PipelineSummary } from '@dashagent/types';
import { ChevronLeft, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ChatThread } from '@/chat/chat-thread';
import { CreatePipeline } from '@/dashboards/create-pipeline';
import { DashboardPage } from '@/dashboards/dashboard-page';
import { useDashboard } from '@/dashboards/use-dashboard';
import { Badge, Skeleton } from '@dashagent/ui';
import { Button } from '@dashagent/ui';
import { EmptyState } from '@dashagent/ui';
import { Kbd } from '@dashagent/ui';
import { LoadingButton } from '@dashagent/ui';
import { Tooltip, TooltipContent, TooltipTrigger } from '@dashagent/ui';
import { call, errorMessage, listen } from '@/lib/data';
import { useTopBarTitle } from '@/lib/top-bar';
import { cn } from '@dashagent/ui';
import { ActionPanel } from './action-panel';
import { modeLabel } from './describe';

/** What the list knows that the open pipeline must follow: a change here means the folder or settings changed. */
const watched = (p: PipelineSummary) => JSON.stringify([p.name, p.description, p.folder, p.settings, p.problems]);

/**
 * A pipeline open. Imported: its chat in the middle and the action panel on the right, which offers Create. Created
 * (M5): its dashboard fills the work area. The page keys on the dashboard's live status, not on the detail's
 * `hasDashboard`, so Create and its undo switch it at once. The top bar shows the way back, the pipeline's name and its
 * mode. Escape goes back to the list.
 */
export function PipelineView({
  pipelineId,
  summary,
  initial,
  instant,
  onBack,
}: {
  pipelineId: PipelineId;
  summary: PipelineSummary | null;
  initial: PipelineDetail | null;
  /** Opened from the keyboard: appear at once. */
  instant: boolean;
  onBack: (instant: boolean) => void;
}) {
  const [pipeline, setPipeline] = useState<PipelineDetail | null>(initial);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const dashboard = useDashboard(pipelineId);

  const load = async () => {
    setLoading(true);
    try {
      setPipeline(await call('pipelines.get', { pipelineId }));
      setError(null);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setLoading(false);
    }
  };

  // Loads once per pipeline; later changes arrive through `pipelines.changed`.
  useEffect(() => {
    if (!initial) void load();
  }, [pipelineId]);

  const current = useRef(pipeline);
  current.current = pipeline;

  // Follow the folder and settings: removed, renamed, fixed or broken.
  useEffect(
    () =>
      listen((event) => {
        if (event.name !== 'pipelines.changed') return;
        const next = event.payload.find((p) => p.id === pipelineId);
        if (!next) {
          onBack(true);
          return;
        }
        if (current.current && watched(current.current) !== watched(next)) {
          void call('pipelines.get', { pipelineId }).then(setPipeline, () => {});
        }
      }),
    [pipelineId, onBack],
  );

  // Escape goes back to the list. In a text field (the chat's composer) the first Escape only leaves the field, unless
  // the field used the key itself; dialogs and menus close first.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.repeat || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      if (document.querySelector('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]')) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) {
        target.blur();
        return;
      }
      onBack(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onBack]);

  // Created or not: the dashboard's status once known, else what the detail says (null while neither has loaded).
  const created = dashboard.info ? dashboard.info.status !== 'none' : (pipeline?.declares.hasDashboard ?? null);

  // Create and its undo change what the folder declares (parameters, the dashboard): read the detail again, and let
  // the new page settle in rather than appear.
  const [switched, setSwitched] = useState(false);
  const lastCreated = useRef(created);
  useEffect(() => {
    const before = lastCreated.current;
    lastCreated.current = created;
    if (before === null || created === null || before === created) return;
    setSwitched(true);
    void call('pipelines.get', { pipelineId }).then(setPipeline, () => {});
  }, [created, pipelineId]);

  const name = pipeline?.name ?? summary?.name ?? '';
  const mode = pipeline?.settings.mode ?? summary?.settings.mode ?? null;
  const title = useMemo(
    () => (
      <div className="flex min-w-0 items-center gap-2">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              aria-label="Back to Pipelines"
              className="-ml-2 w-7 shrink-0 px-0"
              onClick={(event) => onBack(event.detail === 0)}
            >
              <ChevronLeft strokeWidth={1.75} />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" align="start" className="flex items-center gap-2">
            Back to Pipelines <Kbd variant="inverse">Esc</Kbd>
          </TooltipContent>
        </Tooltip>
        <h1 className="min-w-0 truncate text-body font-medium text-fg" title={name}>
          {name}
        </h1>
        {mode && <Badge>{modeLabel(mode)}</Badge>}
      </div>
    ),
    [name, mode, onBack],
  );
  useTopBarTitle(title);

  // Nothing to show until we know which page this is; both answers come quickly, so no skeleton flashes.
  if (created === null && !error) return null;

  if (created && (pipeline || !error)) {
    if (!pipeline) return null;
    return (
      <DashboardPage
        pipeline={pipeline}
        onPipeline={setPipeline}
        dashboard={dashboard}
        onRemoved={() => onBack(false)}
        instant={instant && !switched}
      />
    );
  }

  return (
    <div
      className={cn(
        'grid h-full min-h-0 grid-cols-[minmax(0,1fr)_360px]',
        (!instant || switched) && 'transition-opacity duration-180 ease-out starting:opacity-0 motion-reduce:duration-120',
      )}
    >
      <section aria-label="Chat" className="flex min-h-0 min-w-0 flex-col overflow-hidden">
        <ChatThread chatId={pipelineId} />
      </section>
      <aside aria-label="Action panel" className="flex min-h-0 min-w-0 flex-col border-l border-border">
        {pipeline ? (
          <ActionPanel
            key={pipeline.id}
            pipeline={pipeline}
            onPipeline={setPipeline}
            onRemoved={() => onBack(false)}
            footer={<CreatePipeline pipeline={pipeline} job={dashboard.info?.job ?? null} />}
          />
        ) : error ? (
          <EmptyState
            icon={TriangleAlert}
            title="Couldn't open this pipeline"
            action={
              <LoadingButton onClick={() => void load()} loading={loading}>
                Try again
              </LoadingButton>
            }
          >
            {error}
          </EmptyState>
        ) : (
          <PanelSkeleton />
        )}
      </aside>
    </div>
  );
}

function PanelSkeleton() {
  return (
    <div aria-busy aria-label="Loading the pipeline" className="flex flex-col">
      <div className="flex h-11 items-center gap-2 border-b border-border px-3">
        <Skeleton className="h-4 w-10" />
        <Skeleton className="h-4 w-14" />
        <Skeleton className="h-4 w-14" />
      </div>
      <div className="flex flex-col gap-3 px-4 pt-5">
        <Skeleton className="h-8 w-full" />
        <div className="flex items-center justify-between">
          <Skeleton className="h-3.5 w-44" />
          <Skeleton className="h-8 w-16" />
        </div>
      </div>
    </div>
  );
}
