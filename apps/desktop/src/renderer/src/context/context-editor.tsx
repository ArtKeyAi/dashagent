import type { ContextScope } from '@dashagent/types';
import { Button, Notice, Skeleton } from '@dashagent/ui';
import { ItemsSection } from './items-section';
import { NotesField } from './notes-field';
import { scopeKey, useContextInfo } from './use-context';

/**
 * One scope's context: its notes, then its files and pages with the budget a step gets. Used on the Context page
 * (app-wide) and in a dashboard's Context panel (the pipeline, and each step). `page` adds the page's shortcuts and
 * lets its empty state hold the primary action; in the panel the dashboard keeps both.
 */
export function ContextEditor({ scope, page = false }: { scope: ContextScope; page?: boolean }) {
  // A new scope starts over: its own draft, its own busy rows.
  return <Editor key={scopeKey(scope)} scope={scope} page={page} />;
}

function Editor({ scope, page }: { scope: ContextScope; page: boolean }) {
  const { info, error, reload, apply } = useContextInfo(scope);

  if (!info) {
    if (error) {
      return (
        <Notice
          tone="failed"
          action={
            <Button size="sm" onClick={reload}>
              Try again
            </Button>
          }
        >
          Couldn’t load the context: {error}
        </Notice>
      );
    }
    return <EditorSkeleton rows={page ? 8 : 6} />;
  }

  return (
    <div className="flex min-w-0 flex-col gap-8">
      <NotesField scope={scope} info={info} onSaved={apply} rows={page ? 8 : 6} />
      <ItemsSection scope={scope} info={info} apply={apply} shortcuts={page} primaryEmpty={page} />
    </div>
  );
}

/** Holds the editor's shape while it loads, so nothing jumps when it arrives. */
function EditorSkeleton({ rows }: { rows: number }) {
  return (
    <div aria-busy aria-label="Loading the context" className="flex flex-col gap-8">
      <div className="flex flex-col gap-1.5">
        <Skeleton className="h-[18px] w-12" />
        {/* The textarea's height: its rows, its padding and its border. */}
        <Skeleton className={rows === 8 ? 'h-[174px] w-full' : 'h-[134px] w-full'} />
        <Skeleton className="h-4 w-64" />
      </div>
      <div className="flex flex-col gap-3">
        <Skeleton className="h-7 w-28" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
    </div>
  );
}
