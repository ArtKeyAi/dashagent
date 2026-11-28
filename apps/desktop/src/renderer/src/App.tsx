import type { PipelineId } from '@dashagent/types';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AgentsPage } from '@/agents/agents-page';
import { ProposalPopup } from '@/attention/proposal-popup';
import { ChatPage } from '@/chat/chat-page';
import { ContextPage } from '@/context/context-page';
import { pages, RAIL_WIDTH, settingsPage, shortcutKey, Sidebar, SIDEBAR_WIDTH, type Page } from '@/components/sidebar';
import { TopBar } from '@/components/top-bar';
import { Button, Kbd, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@dashagent/ui';
import { EnvironmentPage } from '@/environment/environment-page';
import { request } from '@/lib/api';
import { whenLeaving } from '@/lib/leave-guard';
import { followPipelineHash, onAppPage, usePipelineRequest } from '@/lib/navigate';
import { requestImport, useOpenDashboard } from '@/lib/rail';
import { TopBarTitleProvider, useTopBarSlot } from '@/lib/top-bar';
import { PipelinesPage } from '@/pipelines/pipelines-page';
import { SchedulesPage } from '@/schedules/schedules-page';
import { SettingsPage } from '@/settings/settings-page';

// A per-install convenience: if storage is unavailable, the app simply opens on Agents again.
const SEEN_AGENTS = 'dashagent.seenAgents';
function seenAgents(): boolean {
  try {
    return localStorage.getItem(SEEN_AGENTS) === '1';
  } catch {
    return false;
  }
}
function rememberSeenAgents(): void {
  try {
    localStorage.setItem(SEEN_AGENTS, '1');
  } catch {
    // Nothing to do: the first-run page shows again next time.
  }
}

/** The window: sidebar and top bar in `bg-subtle` around the work area in `bg` (DESIGN.md "The shell"). */
export function App() {
  // The first run opens on Agents, chosen before the first render so nothing flashes.
  const [firstRun] = useState(() => !seenAgents());
  const [page, setPage] = useState<Page>(firstRun ? 'agents' : 'pipelines');
  const navigated = useRef(false);
  const current = useRef(page);
  current.current = page;

  // Leaving the page drops an editor's unsaved draft, so that asks first (M6).
  const navigate = (next: Page) => {
    const go = () => {
      navigated.current = true;
      setPage(next);
    };
    if (next === current.current) go();
    else whenLeaving(go);
  };
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  // M6b: another part of the app can ask for a page (a failed run's notice opens Environment).
  useEffect(() => onAppPage((next) => navigateRef.current(next)), []);

  // While a pipeline's dashboard is open, the sidebar narrows to its rail (DESIGN.md, "The rail"). Expanding it holds for
  // that dashboard only: opening one again, or another one, starts narrow, and other pages always have the full sidebar.
  const dashboard = useOpenDashboard();
  const [expandedFor, setExpandedFor] = useState<PipelineId | null>(null);
  const [railInstant, setRailInstant] = useState(false);
  useEffect(() => {
    setRailInstant(false);
    if (expandedFor !== null && expandedFor !== dashboard) setExpandedFor(null);
  }, [dashboard]);
  const onDashboard = page === 'pipelines' && dashboard !== null;
  const rail = onDashboard && expandedFor !== dashboard;

  // The column's width changes once, so the dashboard's frame is laid out once. A click then slides the top bar and the
  // work area from where they were (transform only), over the sidebar's cross-fade. Ctrl+B switches at once.
  const topRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const slide = useRef(0);
  const toggleRail = (fromKeyboard: boolean): boolean => {
    if (!onDashboard || dashboard === null) return false;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    slide.current = fromKeyboard || reduce ? 0 : (rail ? -1 : 1) * (SIDEBAR_WIDTH - RAIL_WIDTH);
    setRailInstant(fromKeyboard);
    setExpandedFor(rail ? dashboard : null);
    return true;
  };
  const toggleRef = useRef(toggleRail);
  toggleRef.current = toggleRail;
  useLayoutEffect(() => {
    const dx = slide.current;
    slide.current = 0;
    for (const element of [topRef.current, mainRef.current]) {
      if (!element) continue;
      // From where it is on screen now, so a second click mid-slide carries on from there.
      const transform = getComputedStyle(element).transform;
      const now = transform && transform !== 'none' ? new DOMMatrixReadOnly(transform).m41 : 0;
      for (const running of element.getAnimations()) running.cancel();
      if (dx + now === 0) continue;
      element.animate([{ transform: `translateX(${dx + now}px)` }, { transform: 'translateX(0)' }], {
        duration: 200,
        easing: 'cubic-bezier(0.23, 1, 0.32, 1)',
      });
    }
  }, [rail]);

  // Later runs also open on Agents while no agent is ready to use.
  useEffect(() => {
    if (firstRun) {
      rememberSeenAgents();
      return;
    }
    request('agents.list', {}).then(
      (agents) => {
        if (!navigated.current && !agents.some((agent) => agent.isDefault)) setPage('agents');
      },
      () => {},
    );
  }, [firstRun]);

  // Ctrl+1..6 (⌘ on macOS) switch pages; Ctrl+, opens Settings.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      // Ctrl+B (⌘B) expands or narrows the sidebar while a dashboard is open.
      if (event.key.toLowerCase() === 'b') {
        if (toggleRef.current(true)) event.preventDefault();
        return;
      }
      const target = event.key === ',' ? settingsPage : pages[Number(event.key) - 1];
      if (!target) return;
      event.preventDefault();
      navigate(target.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Opening a pipeline from elsewhere (the waiting list, the Schedules page, or main's `#pipeline=<id>` from the tray or
  // a notification) switches to Pipelines first; the Pipelines page then opens it.
  useEffect(() => followPipelineHash(), []);
  const pipelineRequest = usePipelineRequest();
  useEffect(() => {
    if (pipelineRequest) navigate('pipelines');
  }, [pipelineRequest?.seq]);

  const [pageTitle, setPageTitle] = useTopBarSlot();
  const title = pageTitle ?? [...pages, settingsPage].find((item) => item.id === page)?.label ?? '';

  return (
    <TooltipProvider delayDuration={500} skipDelayDuration={300}>
      <div
        className="grid h-full grid-rows-[44px_minmax(0,1fr)] overflow-hidden"
        style={{ gridTemplateColumns: `${rail ? RAIL_WIDTH : SIDEBAR_WIDTH}px minmax(0,1fr)` }}
      >
        <Sidebar page={page} onNavigate={navigate} rail={rail} instant={railInstant} onImport={requestImport} />
        {/* Above the sidebar, so they slide over its fading layer. */}
        <div ref={topRef} className="relative z-10 min-w-0 bg-bg-subtle">
          <TopBar title={title} leading={onDashboard ? <RailToggle rail={rail} onToggle={toggleRail} /> : undefined} />
        </div>
        <main ref={mainRef} className="relative z-10 overflow-auto rounded-tl-md select-text border-t border-l border-border bg-bg">
          <TopBarTitleProvider value={setPageTitle}>
            {page === 'pipelines' && <PipelinesPage />}
            {page === 'schedules' && <SchedulesPage />}
            {page === 'chat' && <ChatPage />}
            {page === 'agents' && <AgentsPage />}
            {page === 'environment' && <EnvironmentPage />}
            {page === 'context' && <ContextPage />}
            {page === 'settings' && <SettingsPage />}
          </TopBarTitleProvider>
        </main>
      </div>
      {/* Above every page: a dashboard's or an agent's schedule proposal, waiting for Turn on or Decline. */}
      <ProposalPopup />
    </TooltipProvider>
  );
}

/** Before the title while a dashboard is open: expands the rail to the full sidebar, or narrows it again (Ctrl+B). */
function RailToggle({ rail, onToggle }: { rail: boolean; onToggle: (fromKeyboard: boolean) => boolean }) {
  const label = rail ? 'Expand the sidebar' : 'Collapse the sidebar';
  const Icon = rail ? PanelLeftOpen : PanelLeftClose;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          aria-label={label}
          aria-expanded={!rail}
          className="no-drag -ml-3 w-7 shrink-0 px-0"
          onClick={(event) => onToggle(event.detail === 0)}
        >
          <Icon strokeWidth={1.75} aria-hidden />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom" align="start" className="flex items-center gap-2">
        {label} <Kbd variant="inverse">{shortcutKey}B</Kbd>
      </TooltipContent>
    </Tooltip>
  );
}
