import {
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@halfdesk/ui';
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ErrorBoundary } from './boundary';
import { ChevronDownIcon } from './icons';
import { view } from './view';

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
  /** Leaves the page out, for example Parameters when the suite has none. */
  hidden?: boolean;
}

const PagesContext = createContext<{ current: string; go: (id: string) => void } | null>(null);

/** The page shown, and `go(id)` to show another (a "See all" link on the overview). Inside `<Pages>` only. */
export function usePages() {
  const pages = useContext(PagesContext);
  if (!pages) throw new Error('usePages() works inside <Pages>.');
  return pages;
}

/** The id of the page a control is on, or '' outside `<Pages>`: the frame's view files tabs and sheets under it. */
export function usePageId(): string {
  return useContext(PagesContext)?.current ?? '';
}

/** A navigation item's look, in the sidebar and in the narrow frame's tab row: 32px, a 16px icon, the current one filled. */
const itemClass = (current: boolean) =>
  cn(
    'flex h-8 min-w-0 shrink-0 items-center gap-2 rounded-sm px-2 text-left text-body transition-colors duration-120 ease-out [&_svg]:size-4 [&_svg]:shrink-0',
    current ? 'bg-bg-emphasis font-medium text-fg' : 'text-fg-secondary hover:bg-bg-muted hover:text-fg',
  );

function ItemLabel({ page, wide }: { page: PageEntry; wide?: boolean }) {
  return (
    <>
      {page.icon}
      <span className={cn('min-w-0 truncate', wide && 'flex-1')} title={page.title}>
        {page.title}
      </span>
      {page.badge}
    </>
  );
}

/** ←/→ (and Home/End) move between a row's tabs; Enter or Space shows one. */
function onArrows(event: KeyboardEvent<HTMLElement>) {
  const keys: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, Home: -Infinity, End: Infinity };
  if (!(event.key in keys)) return;
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-tab]')];
  const at = items.indexOf(document.activeElement as HTMLElement);
  if (at < 0) return;
  event.preventDefault();
  const step = keys[event.key]!;
  const next = Number.isFinite(step) ? Math.min(items.length - 1, Math.max(0, at + step)) : step < 0 ? 0 : items.length - 1;
  items[next]?.focus();
}

/**
 * The sidebar's pages as a tab row, for a frame under 1100px when a page has no icon to fold to (M6d): the same items
 * in a row, and the ones that don't fit in a More menu at the row's end. An invisible copy of the row measures each
 * item, so the split never jumps.
 */
function TabRow({ pages, current, go, header }: { pages: PageEntry[]; current: string; go: (id: string) => void; header?: ReactNode }) {
  const row = useRef<HTMLDivElement>(null);
  const measure = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(pages.length);
  const ids = pages.map((page) => page.id).join('\n');

  useLayoutEffect(() => {
    const box = row.current;
    const ruler = measure.current;
    if (!box || !ruler) return;
    const fit = () => {
      const items = [...ruler.children] as HTMLElement[];
      const more = items.pop()?.offsetWidth ?? 0;
      const gap = 2;
      const widths = items.map((item) => item.offsetWidth + gap);
      const room = box.clientWidth;
      if (widths.reduce((sum, width) => sum + width, 0) <= room) return setShown(widths.length);
      let used = more;
      let count = 0;
      while (count < widths.length && used + widths[count]! <= room) used += widths[count++]!;
      setShown(count);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(box);
    return () => observer.disconnect();
  }, [ids, current]);

  const visible = pages.slice(0, shown);
  const rest = pages.slice(shown);
  const inMore = rest.some((page) => page.id === current);

  return (
    <div className="sticky top-0 z-20 flex h-12 min-w-0 items-center gap-4 border-b border-border bg-bg px-6 min-[1100px]:hidden">
      {header}
      <div className="relative flex min-w-0 flex-1 items-center">
        <div ref={row} role="tablist" aria-label="Pages" aria-orientation="horizontal" onKeyDown={onArrows} className="flex min-w-0 flex-1 items-center gap-0.5 overflow-hidden">
          {visible.map((page) => (
            <button
              key={page.id}
              type="button"
              role="tab"
              data-tab
              aria-selected={page.id === current}
              tabIndex={page.id === current ? 0 : -1}
              onClick={() => go(page.id)}
              className={cn(itemClass(page.id === current), 'max-w-56')}
            >
              <ItemLabel page={page} />
            </button>
          ))}
          {rest.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" data-tab tabIndex={inMore ? 0 : -1} className={itemClass(inMore)} aria-label={`More pages (${rest.length})`}>
                  <span>More</span>
                  {rest.find((page) => page.badge)?.badge}
                  <ChevronDownIcon aria-hidden />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="max-w-72">
                {rest.map((page) => (
                  <DropdownMenuItem key={page.id} onSelect={() => go(page.id)} className={cn(page.id === current && 'bg-bg-emphasis font-medium')}>
                    <ItemLabel page={page} wide />
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        {/* The ruler: every item and the More button at their natural width, never seen or reached. */}
        <div ref={measure} aria-hidden className="pointer-events-none invisible absolute top-0 left-0 flex h-0 items-center gap-0.5 overflow-hidden whitespace-nowrap">
          {pages.map((page) => (
            <span key={page.id} className={cn(itemClass(page.id === current), 'max-w-56')}>
              <ItemLabel page={page} />
            </span>
          ))}
          <span className={itemClass(false)}>
            <span>More</span>
            <ChevronDownIcon />
          </span>
        </div>
      </div>
    </div>
  );
}

/**
 * A dashboard's pages, switched in place: a tab row on top, or a sidebar on the left (`layout="sidebar"`, 184px). In a
 * frame under 1100px the sidebar folds to a 48px rail of its icons, each with its name in a tooltip, so the frame gets
 * no second bar under the app's; if a page has no icon it becomes a tab row with a More menu instead. `header` names
 * the product atop the sidebar (or before the tabs), and the rail leaves it out: the app's bar names the suite. Pages in
 * the `secondary` group sit at the sidebar's foot, like Settings in any SaaS app. It's state only and never changes the
 * frame's address; switching is instant because it's frequent. Arrow keys move between tabs. A reload of the frame keeps the page (`view.ts`).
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
  // After a reload (a new build, Keep, a preview) it opens on the page the user was on, if that page is still there.
  const first = useRef(initial ?? visible[0]?.id ?? '').current;
  const [chosen, setChosen] = useState(() => view.take('page', first, true) ?? first);
  const current = visible.some((page) => page.id === chosen) ? chosen : (visible[0]?.id ?? '');
  const navigable = visible.length > 1;
  useEffect(() => view.note('page', { start: first, now: current }), [first, current]);

  const go = (id: string) => {
    if (id === current) return;
    setChosen(id);
    window.scrollTo({ top: 0 });
  };

  const title = header && (
    <p className="hidden max-w-40 shrink-0 truncate py-3.5 text-body font-medium text-fg sm:block" title={header.subtitle ? `${header.title} · ${header.subtitle}` : header.title}>
      {header.title}
    </p>
  );

  const trigger = (page: PageEntry) => (
    <TabsTrigger key={page.id} value={page.id} className="max-w-56">
      {page.icon}
      <span className="truncate">{page.title}</span>
      {page.badge}
    </TabsTrigger>
  );

  const tabs = (
    <div className="sticky top-0 z-20 flex min-w-0 items-center gap-4 border-b border-border bg-bg px-6">
      {title}
      {navigable && (
        <TabsList aria-label="Pages" className="h-12 min-w-0 flex-1 overflow-x-auto">
          {primary.map(trigger)}
          {secondary.length > 0 && <span aria-hidden className="mr-1 ml-auto h-4 w-px shrink-0 bg-border" />}
          {secondary.map(trigger)}
        </TabsList>
      )}
    </div>
  );

  const sidebar = layout === 'sidebar' && (navigable || header);
  // Under 1100px the sidebar folds to its icons when every page has one; otherwise its pages become a tab row.
  const rail = sidebar && navigable && visible.every((page) => page.icon);

  const item = (page: PageEntry) => {
    const button = (
      <button
        key={page.id}
        type="button"
        aria-current={page.id === current ? 'page' : undefined}
        aria-label={rail ? page.title : undefined}
        onClick={() => go(page.id)}
        className={cn(itemClass(page.id === current), rail && 'relative max-[1100px]:justify-center max-[1100px]:px-0')}
      >
        {page.icon}
        <span className={cn('min-w-0 flex-1 truncate', rail && 'max-[1100px]:hidden')} title={page.title}>
          {page.title}
        </span>
        {/* On the rail, the badge sits on the icon's corner. */}
        {page.badge && <span className={cn('flex shrink-0', rail && 'max-[1100px]:absolute max-[1100px]:top-1 max-[1100px]:right-1')}>{page.badge}</span>}
      </button>
    );
    if (!rail) return button;
    return (
      <Tooltip key={page.id}>
        <TooltipTrigger asChild>{button}</TooltipTrigger>
        <TooltipContent side="right" className="min-[1100px]:hidden">
          {page.title}
        </TooltipContent>
      </Tooltip>
    );
  };

  // The narrow frame's bar, only when the sidebar can't fold to a rail: its pages as a tab row. With one page there's
  // nothing to switch, and the app's bar already names the suite.
  const narrowBar = navigable && !rail ? <TabRow pages={visible} current={current} go={go} header={title} /> : null;

  return (
    <PagesContext.Provider value={{ current, go }}>
      <Tabs value={current} onValueChange={go} orientation={layout === 'sidebar' ? 'vertical' : 'horizontal'} className="min-h-screen">
        {layout === 'tabs' ? (navigable || header) && tabs : sidebar && narrowBar}
        <div className={cn(sidebar && (rail ? 'flex' : 'min-[1100px]:flex'))}>
          {sidebar && (
            <nav
              aria-label="Pages"
              className={cn(
                'sticky top-0 h-screen shrink-0 flex-col border-r border-border bg-bg-subtle',
                rail ? 'flex w-12 min-[1100px]:w-[184px]' : 'hidden w-[184px] min-[1100px]:flex',
              )}
            >
              {header && (
                <div className="hidden shrink-0 px-4 pt-4 pb-2 min-[1100px]:block">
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
          {/* The bottom keeps room for the RunPanel (it sets `--run-panel-space`), so it never covers the end of a page:
              a table's last row, or the footer of a page that isn't a <Page>, such as an onboarding step (QA). */}
          <div className="min-w-0 flex-1 pb-[var(--run-panel-space,0px)]">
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
