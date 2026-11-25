import type { PipelineSummary } from '@dashagent/types';
import { FolderPlus, TriangleAlert, Workflow } from 'lucide-react';
import { Skeleton } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Kbd } from '@/components/ui/kbd';
import { Notice } from '@/components/ui/notice';
import { LoadingButton } from '@/components/ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { formatAgo } from '@/lib/intl';
import { modeLabel, pipelineMark } from './describe';
import { StatusMark } from './status-mark';

// Name, state, and when it last ran over its mode: two quiet columns leave the name the room at 960px.
const columns = 'grid-cols-[minmax(0,1fr)_minmax(0,9.5rem)_minmax(0,9rem)]';

/** Every pipeline: its state, name, what it does, when it last ran and its mode. A row opens the pipeline. */
export function PipelineList({
  pipelines,
  loadError,
  adding,
  addError,
  now,
  onAdd,
  onOpen,
  onRetry,
}: {
  pipelines: PipelineSummary[] | null;
  loadError: string | null;
  adding: boolean;
  addError: string | null;
  now: number;
  onAdd: () => void;
  onOpen: (pipeline: PipelineSummary, instant: boolean) => void;
  onRetry: () => void;
}) {
  const addButton = (primary: boolean) => (
    <Tooltip>
      <TooltipTrigger asChild>
        <LoadingButton variant={primary ? 'primary' : 'secondary'} size={primary ? 'md' : 'sm'} loading={adding} onClick={onAdd}>
          <FolderPlus strokeWidth={1.75} aria-hidden />
          Add pipeline from folder
          {primary && (
            <Kbd variant="inherit" className="ml-1">
              N
            </Kbd>
          )}
        </LoadingButton>
      </TooltipTrigger>
      <TooltipContent side="bottom" align={primary ? 'center' : 'end'} className="flex items-center gap-2">
        Pick a folder that holds a pipeline <Kbd variant="inverse">N</Kbd>
      </TooltipContent>
    </Tooltip>
  );

  const addNotice = addError && (
    <Notice tone="failed" className="mt-3 max-w-[640px]">
      Couldn't add that folder: {addError}
    </Notice>
  );

  if (pipelines === null && loadError) {
    return (
      <EmptyState
        icon={TriangleAlert}
        title="Couldn't load your pipelines"
        action={
          <Button onClick={onRetry}>Try again</Button>
        }
      >
        {loadError}
      </EmptyState>
    );
  }

  if (pipelines?.length === 0) {
    return (
      <div className="flex min-h-full items-center justify-center pb-16">
        <EmptyState
          icon={Workflow}
          title="No pipelines yet"
          action={
            <>
              {addButton(true)}
              <p className="text-caption text-fg-tertiary">Importing from GitHub and other tools arrives in a later update.</p>
              {addNotice}
            </>
          }
        >
          A pipeline is a folder of agent steps that runs on your own agents. Add a folder that holds a pipeline.yaml or
          an agents folder.
        </EmptyState>
      </div>
    );
  }

  return (
    <div className="px-6 pt-5 pb-16">
      <header className="flex min-h-8 flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <p className="max-w-[640px] text-body text-fg-secondary">
          Each pipeline is a folder of agent steps. Open one to run it, or to talk to it in its chat.
        </p>
        <div className="ml-auto">{addButton(false)}</div>
      </header>
      {addNotice}

      {pipelines === null ? (
        <ul aria-label="Loading pipelines" aria-busy className="mt-4 border-t border-border">
          {[0, 1, 2, 3].map((row) => (
            <li key={row} className={`grid ${columns} items-center gap-x-6 border-b border-border py-3`}>
              <div className="flex flex-col gap-1.5 py-0.5">
                <Skeleton className="h-3.5 w-36" />
                <Skeleton className="h-3 w-56 max-w-full" />
              </div>
              <Skeleton className="h-3.5 w-20" />
              <div className="flex flex-col gap-1.5 py-0.5">
                <Skeleton className="h-3 w-24" />
                <Skeleton className="h-3 w-16" />
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <ul aria-label="Pipelines" className="mt-4 border-t border-border">
          {pipelines.map((pipeline) => (
            <PipelineRow key={pipeline.id} pipeline={pipeline} now={now} onOpen={onOpen} />
          ))}
        </ul>
      )}
    </div>
  );
}

function PipelineRow({
  pipeline,
  now,
  onOpen,
}: {
  pipeline: PipelineSummary;
  now: number;
  onOpen: (pipeline: PipelineSummary, instant: boolean) => void;
}) {
  const mark = pipelineMark(pipeline);
  const problem = pipeline.problems[0];
  const detail = problem
    ? `${problem.file}${problem.line !== null ? `:${problem.line}` : ''} · ${problem.message}`
    : pipeline.description;
  return (
    <li className="border-b border-border">
      <button
        type="button"
        // A click from the keyboard (Enter or Space) has no pointer detail: it opens without animation.
        onClick={(event) => onOpen(pipeline, event.detail === 0)}
        className={`-mx-3 grid w-[calc(100%+24px)] ${columns} items-center gap-x-6 px-3 py-2.5 text-left transition-colors duration-120 ease-out hover:bg-bg-muted`}
      >
        <span className="min-w-0">
          <span className="block truncate text-body font-medium text-fg" title={pipeline.name}>
            {pipeline.name}
          </span>
          {detail && (
            <span className="block truncate text-caption text-fg-tertiary" title={detail}>
              {detail}
            </span>
          )}
        </span>
        <span className="flex min-w-0 items-center gap-2 text-body text-fg-secondary">
          <StatusMark mark={mark} />
          <span className="truncate">{mark.label}</span>
        </span>
        <span className="min-w-0 text-caption">
          <span className="block truncate text-fg-tertiary tabular-nums">
            {pipeline.lastRunAt ? `Ran ${formatAgo(pipeline.lastRunAt, now)}` : 'Never run'}
          </span>
          <span className="block truncate text-fg-secondary">{modeLabel(pipeline.settings.mode)}</span>
        </span>
      </button>
    </li>
  );
}
