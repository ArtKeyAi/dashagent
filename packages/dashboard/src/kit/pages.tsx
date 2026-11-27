import { cn, Tabs, TabsContent, TabsList, TabsTrigger } from '@dashagent/ui';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { ErrorBoundary } from './boundary';

export interface PageEntry {
  /** Stable id, for `usePages().go(id)`. */
  id: string;
  /** The page's name in the navigation, in sentence case. */
  title: string;
  content: ReactNode;
  /** A 16px icon before the title, from the kit's icons: `<LinkIcon />`. */
  icon?: ReactNode;
  /**
   * `secondary` pages sit apart from the product's own pages: at the sidebar's foot under a divider, or at the end of
   * the tab row. For settings and the agent details (activity, tasks), if the dashboard shows them at all.
   */
  group?: 'primary' | 'secondary';
  /** Something beside the title that carries state, such as `<StatusDot tone="waiting" />` while runs wait for you. */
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
 * A dashboard's pages, switched in place: a tab row on top, or a sidebar on the left (`layout="sidebar"`, which turns
 * into the tab row on narrow frames). `header` names the product atop the sidebar (or before the tabs). Pages in the
 * `secondary` group sit at the sidebar's foot, like Settings in any SaaS app. It's state only and never changes the
 * frame's address; switching is instant because it's frequent. Arrow keys move between tabs.
 */
export function Pages({
  pages,
  layout = 'tabs',
  initial,
  header,
}: {
  pages: PageEntry[];
  layout?: 'tabs' | 'sidebar';
  /** The page shown first. Default: the first one. */
  initial?: string;
  /** The product's name, and a line under it (in the sidebar only), such as the site or the client it serves. */
  header?: { title: string; subtitle?: string };
}) {
  const shown = pages.filter((page) => !page.hidden);
  const primary = shown.filter((page) => page.group !== 'secondary');
  const secondary = shown.filter((page) => page.group === 'secondary');
  const visible = [...primary, ...secondary];
  const [chosen, setChosen] = useState(initial ?? visible[0]?.id ?? '');
  const current = visible.some((page) => page.id === chosen) ? chosen : (visible[0]?.id ?? '');
  const navigable = visible.length > 1;

  const go = (id: string) => {
    if (id === current) return;
    setChosen(id);
    window.scrollTo({ top: 0 });
  };

  const trigger = (page: PageEntry) => (
    <TabsTrigger key={page.id} value={page.id} className="max-w-56">
      {page.icon}
      <span className="truncate">{page.title}</span>
      {page.badge}
    </TabsTrigger>
  );

  const tabs = (className?: string) => (
    <div className={cn('sticky top-0 z-20 flex min-w-0 items-center gap-4 border-b border-border bg-bg px-6', className)}>
      {header && (
        <p className="hidden max-w-40 shrink-0 truncate py-3.5 text-body font-medium text-fg sm:block lg:max-w-56" title={header.subtitle ? `${header.title} · ${header.subtitle}` : header.title}>
          {header.title}
        </p>
      )}
      {navigable && (
        <TabsList aria-label="Pages" className="h-12 min-w-0 flex-1 overflow-x-auto">
          {primary.map(trigger)}
          {secondary.length > 0 && <span aria-hidden className="mr-1 ml-auto h-4 w-px shrink-0 bg-border" />}
          {secondary.map(trigger)}
        </TabsList>
      )}
    </div>
  );

  const item = (page: PageEntry) => (
    <button
      key={page.id}
      type="button"
      aria-current={page.id === current ? 'page' : undefined}
      onClick={() => go(page.id)}
      className={cn(
        'flex h-8 min-w-0 shrink-0 items-center gap-2 rounded-sm px-2 text-left text-body [&_svg]:size-4 [&_svg]:shrink-0',
        page.id === current ? 'bg-bg-emphasis font-medium text-fg' : 'text-fg-secondary hover:bg-bg-muted hover:text-fg',
      )}
    >
      {page.icon}
      <span className="min-w-0 flex-1 truncate" title={page.title}>
        {page.title}
      </span>
      {page.badge}
    </button>
  );

  const sidebar = layout === 'sidebar' && (navigable || header);
  const topBar = (navigable || header) && (layout === 'tabs' ? tabs() : tabs('md:hidden'));

  return (
    <PagesContext.Provider value={{ current, go }}>
      <Tabs value={current} onValueChange={go} orientation={layout === 'sidebar' ? 'vertical' : 'horizontal'} className="min-h-screen">
        {topBar}
        <div className={cn(sidebar && 'md:flex')}>
          {sidebar && (
            <nav aria-label="Pages" className="sticky top-0 hidden h-screen w-56 shrink-0 flex-col border-r border-border bg-bg-subtle md:flex">
              {header && (
                <div className="shrink-0 px-4 pt-4 pb-2">
                  <p className="truncate text-body font-medium text-fg" title={header.title}>
                    {header.title}
                  </p>
                  {header.subtitle && (
                    <p className="truncate text-caption text-fg-tertiary" title={header.subtitle}>
                      {header.subtitle}
                    </p>
                  )}
                </div>
              )}
              {navigable && (
                <>
                  <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto p-2">{primary.map(item)}</div>
                  {secondary.length > 0 && <div className="flex shrink-0 flex-col gap-0.5 border-t border-border p-2">{secondary.map(item)}</div>}
                </>
              )}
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
