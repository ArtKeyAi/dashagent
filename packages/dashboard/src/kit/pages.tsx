import { cn, Tabs, TabsContent, TabsList, TabsTrigger } from '@dashagent/ui';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { ErrorBoundary } from './boundary';

export interface PageEntry {
  /** Stable id, for `usePages().go(id)`. */
  id: string;
  /** The tab's label, in sentence case. */
  title: string;
  content: ReactNode;
  /** Something beside the label that carries state, such as `<StatusDot tone="waiting" />` while runs wait for you. */
  badge?: ReactNode;
  /** Leaves the page out, for example Parameters when the pipeline has none. */
  hidden?: boolean;
}

const PagesContext = createContext<{ current: string; go: (id: string) => void } | null>(null);

/** The page shown, and `go(id)` to show another (a "See all" link on the overview). Inside `<Pages>` only. */
export function usePages() {
  const pages = useContext(PagesContext);
  if (!pages) throw new Error('usePages() works inside <Pages>.');
  return pages;
}

/**
 * A dashboard's pages, switched in place: a tab row on top, or a list on the left (`layout="sidebar"`, which turns
 * into the tab row on narrow frames). It's state only and never changes the frame's address; switching is instant
 * because it's frequent. Arrow keys move between tabs.
 */
export function Pages({
  pages,
  layout = 'tabs',
  initial,
}: {
  pages: PageEntry[];
  layout?: 'tabs' | 'sidebar';
  /** The page shown first. Default: the first one. */
  initial?: string;
}) {
  const visible = pages.filter((page) => !page.hidden);
  const [chosen, setChosen] = useState(initial ?? visible[0]?.id ?? '');
  const current = visible.some((page) => page.id === chosen) ? chosen : (visible[0]?.id ?? '');

  const go = (id: string) => {
    if (id === current) return;
    setChosen(id);
    window.scrollTo({ top: 0 });
  };

  const tabs = (className?: string) => (
    <div className={cn('sticky top-0 z-20 border-b border-border bg-bg px-6', className)}>
      <TabsList aria-label="Pages" className="h-12 overflow-x-auto">
        {visible.map((page) => (
          <TabsTrigger key={page.id} value={page.id} className="max-w-56">
            <span className="truncate">{page.title}</span>
            {page.badge}
          </TabsTrigger>
        ))}
      </TabsList>
    </div>
  );

  return (
    <PagesContext.Provider value={{ current, go }}>
      <Tabs value={current} onValueChange={go} orientation={layout === 'sidebar' ? 'vertical' : 'horizontal'} className="min-h-screen">
        {visible.length > 1 && layout === 'tabs' && tabs()}
        {visible.length > 1 && layout === 'sidebar' && tabs('md:hidden')}
        <div className={cn(layout === 'sidebar' && visible.length > 1 && 'md:flex')}>
          {visible.length > 1 && layout === 'sidebar' && (
            <nav className="sticky top-0 hidden h-screen w-52 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-border bg-bg-subtle p-2 md:flex">
              {visible.map((page) => (
                <button
                  key={page.id}
                  type="button"
                  aria-current={page.id === current ? 'page' : undefined}
                  onClick={() => go(page.id)}
                  className={cn(
                    'flex h-8 min-w-0 items-center gap-2 rounded-sm px-2 text-left text-body',
                    page.id === current ? 'bg-bg-emphasis font-medium text-fg' : 'text-fg-secondary hover:bg-bg-muted hover:text-fg',
                  )}
                >
                  <span className="min-w-0 flex-1 truncate">{page.title}</span>
                  {page.badge}
                </button>
              ))}
            </nav>
          )}
          <div className="min-w-0 flex-1">
            {visible.map((page) => (
              <TabsContent key={page.id} value={page.id} className="outline-none">
                <ErrorBoundary title={`“${page.title}” stopped working`}>{page.content}</ErrorBoundary>
              </TabsContent>
            ))}
          </div>
        </div>
      </Tabs>
    </PagesContext.Provider>
  );
}
