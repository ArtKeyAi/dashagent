import type { SuiteId, SuiteSummary } from '@dashagent/types';
import { Import, TriangleAlert, Workflow } from 'lucide-react';
import type { ReactNode } from 'react';
import { Skeleton } from '@dashagent/ui';
import { Button } from '@dashagent/ui';
import { EmptyState } from '@dashagent/ui';
import { Kbd } from '@dashagent/ui';
import { Tooltip, TooltipContent, TooltipTrigger } from '@dashagent/ui';
import { formatAgo } from '@dashagent/ui';
import { modeLabel, suiteMark } from './describe';
import { StatusMark } from './status-mark';

// Name, state, and when it last ran over its mode: two quiet columns leave the name the room at 960px.
const columns = 'grid-cols-[minmax(0,1fr)_minmax(0,9.5rem)_minmax(0,9rem)]';

/**
 * Every suite: its state, name, what it does, when it last ran and its mode, with "Dashboard" before the mode when it
 * was Created. A row opens the suite. Imports still open sit above the list; Import (I) is the page's primary action.
 */
export function SuiteList({
  suites,
  waiting,
  created,
  loadError,
  imports,
  now,
  onImport,
  onOpen,
  onRetry,
}: {
  suites: SuiteSummary[] | null;
  /** Suites with anything waiting for the user (`attention.list`), whichever run it's in. */
  waiting: ReadonlySet<SuiteId>;
  /** Suites with a dashboard (Created), as far as known yet. */
  created: ReadonlySet<SuiteId>;
  loadError: string | null;
  /** The open imports' rows, or nothing. */
  imports: ReactNode;
  now: number;
  onImport: (instant: boolean) => void;
  onOpen: (suite: SuiteSummary, instant: boolean) => void;
  onRetry: () => void;
}) {
  // The empty state's button shows its key inside it (DESIGN.md); the header's keeps it in the tooltip.
  const importButton = (inEmptyState: boolean) => (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="primary" onClick={(event) => onImport(event.detail === 0)}>
          <Import strokeWidth={1.75} aria-hidden />
          Import
          {inEmptyState && (
            <Kbd variant="inherit" className="ml-1">
              I
            </Kbd>
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom" align={inEmptyState ? 'center' : 'end'} className="flex items-center gap-2">
        Import a workflow from a folder, file or GitHub <Kbd variant="inverse">I</Kbd>
      </TooltipContent>
    </Tooltip>
  );

  if (suites === null && loadError) {
    return (
      <EmptyState
        icon={TriangleAlert}
        title="Couldn't load your suites"
        action={
          <Button onClick={onRetry}>Try again</Button>
        }
      >
        {loadError}
      </EmptyState>
    );
  }

  if (suites?.length === 0) {
    return (
      <div className="flex min-h-full flex-col">
        {imports && <div className="px-6 pt-5">{imports}</div>}
        <div className="flex flex-1 items-center justify-center pb-16">
          <EmptyState icon={Workflow} title="No suites yet" action={importButton(true)}>
            A suite runs its SOP and actions on your own agents. Import one from a folder, a GitHub repo,
            a plugin, a skill, an MCP server or a .dsuite file.
          </EmptyState>
        </div>
      </div>
    );
  }

  return (
    <div className="px-6 pt-5 pb-16">
      <header className="flex min-h-8 flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <p className="max-w-[640px] text-body text-fg-secondary">
          Each suite runs its SOP and actions on your own agents. Open one to run it, or to talk to it in its chat.
        </p>
        <div className="ml-auto">{importButton(false)}</div>
      </header>
      {imports && (
        <>
          <div className="mt-6">{imports}</div>
          <h2 className="mt-8 text-label text-fg-secondary">AI Suites</h2>
        </>
      )}

      {suites === null ? (
        <ul aria-label="Loading suites" aria-busy className={`${imports ? 'mt-2' : 'mt-4'} border-t border-border`}>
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
        <ul aria-label="AI Suites" className={`${imports ? 'mt-2' : 'mt-4'} border-t border-border`}>
          {suites.map((suite) => (
            <SuiteRow key={suite.id} suite={suite} waiting={waiting.has(suite.id)} created={created.has(suite.id)} now={now} onOpen={onOpen} />
          ))}
        </ul>
      )}
    </div>
  );
}

function SuiteRow({
  suite,
  waiting,
  created,
  now,
  onOpen,
}: {
  suite: SuiteSummary;
  waiting: boolean;
  created: boolean;
  now: number;
  onOpen: (suite: SuiteSummary, instant: boolean) => void;
}) {
  const mark = suiteMark(suite, waiting);
  const problem = suite.problems[0];
  const detail = problem
    ? `${problem.file}${problem.line !== null ? `:${problem.line}` : ''} · ${problem.message}`
    : suite.description;
  return (
    <li className="border-b border-border">
      <button
        type="button"
        // A click from the keyboard (Enter or Space) has no pointer detail: it opens without animation.
        onClick={(event) => onOpen(suite, event.detail === 0)}
        className={`-mx-3 grid w-[calc(100%+24px)] ${columns} items-center gap-x-6 px-3 py-2.5 text-left transition-colors duration-120 ease-out hover:bg-bg-muted`}
      >
        <span className="min-w-0">
          <span className="block truncate text-body font-medium text-fg" title={suite.name}>
            {suite.name}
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
            {suite.lastRunAt ? `Ran ${formatAgo(suite.lastRunAt, now)}` : 'Never run'}
          </span>
          <span className="block truncate text-fg-secondary">
            {created && 'Dashboard · '}
            {modeLabel(suite.settings.mode)}
          </span>
        </span>
      </button>
    </li>
  );
}
