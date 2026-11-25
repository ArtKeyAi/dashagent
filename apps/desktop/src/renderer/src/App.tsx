import { useEffect, useRef, useState } from 'react';
import { AgentsPage } from '@/agents/agents-page';
import { ChatPage } from '@/chat/chat-page';
import { pages, Sidebar, type Page } from '@/components/sidebar';
import { TopBar } from '@/components/top-bar';
import { TooltipProvider } from '@/components/ui/tooltip';
import { EnvironmentPage } from '@/environment/environment-page';
import { request } from '@/lib/api';
import { TopBarTitleProvider, useTopBarSlot } from '@/lib/top-bar';
import { PipelinesPage } from '@/pipelines/pipelines-page';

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

  const navigate = (next: Page) => {
    navigated.current = true;
    setPage(next);
  };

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

  // Ctrl+1..4 (⌘ on macOS) switch pages.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      const target = pages[Number(event.key) - 1];
      if (!target) return;
      event.preventDefault();
      navigate(target.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const [pageTitle, setPageTitle] = useTopBarSlot();
  const title = pageTitle ?? pages.find((item) => item.id === page)?.label ?? '';

  return (
    <TooltipProvider delayDuration={500} skipDelayDuration={300}>
      <div className="grid h-full grid-cols-[240px_minmax(0,1fr)] grid-rows-[44px_minmax(0,1fr)]">
        <Sidebar page={page} onNavigate={navigate} />
        <TopBar title={title} />
        <main className="overflow-auto rounded-tl-md select-text border-t border-l border-border bg-bg">
          <TopBarTitleProvider value={setPageTitle}>
            {page === 'pipelines' && <PipelinesPage />}
            {page === 'chat' && <ChatPage />}
            {page === 'agents' && <AgentsPage />}
            {page === 'environment' && <EnvironmentPage />}
          </TopBarTitleProvider>
        </main>
      </div>
    </TooltipProvider>
  );
}
