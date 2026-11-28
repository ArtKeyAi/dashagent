import { useEffect, useRef, useState } from 'react';
import { AgentsPage } from '@/agents/agents-page';
import { ProposalPopup } from '@/attention/proposal-popup';
import { ChatPage } from '@/chat/chat-page';
import { ContextPage } from '@/context/context-page';
import { pages, settingsPage, Sidebar, type Page } from '@/components/sidebar';
import { TopBar } from '@/components/top-bar';
import { TooltipProvider } from '@dashagent/ui';
import { EnvironmentPage } from '@/environment/environment-page';
import { request } from '@/lib/api';
import { whenLeaving } from '@/lib/leave-guard';
import { followPipelineHash, onAppPage, usePipelineRequest } from '@/lib/navigate';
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
      <div className="grid h-full grid-cols-[240px_minmax(0,1fr)] grid-rows-[44px_minmax(0,1fr)]">
        <Sidebar page={page} onNavigate={navigate} />
        <TopBar title={title} />
        <main className="overflow-auto rounded-tl-md select-text border-t border-l border-border bg-bg">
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
