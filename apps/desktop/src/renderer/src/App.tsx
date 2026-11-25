import { useEffect, useRef, useState } from 'react';
import { AgentsPage } from '@/agents/agents-page';
import { PipelinesEmpty } from '@/components/pipelines-empty';
import { pages, Sidebar, type Page } from '@/components/sidebar';
import { TopBar } from '@/components/top-bar';
import { TooltipProvider } from '@/components/ui/tooltip';
import { EnvironmentPage } from '@/environment/environment-page';
import { request } from '@/lib/api';

/** The window: sidebar and top bar in `bg-subtle` around the work area in `bg` (DESIGN.md "The shell"). */
export function App() {
  const [page, setPage] = useState<Page>('pipelines');
  const navigated = useRef(false);

  const navigate = (next: Page) => {
    navigated.current = true;
    setPage(next);
  };

  // First run: while no agent is ready to use, open on Agents (unless the user has already moved).
  useEffect(() => {
    request('agents.list', {}).then(
      (agents) => {
        if (!navigated.current && !agents.some((agent) => agent.isDefault)) setPage('agents');
      },
      () => {},
    );
  }, []);

  // Ctrl+1..3 (⌘ on macOS) switch pages.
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

  const title = pages.find((item) => item.id === page)?.label ?? '';

  return (
    <TooltipProvider delayDuration={500} skipDelayDuration={300}>
      <div className="grid h-full grid-cols-[240px_minmax(0,1fr)] grid-rows-[44px_minmax(0,1fr)]">
        <Sidebar page={page} onNavigate={navigate} />
        <TopBar title={title} />
        <main className="overflow-auto rounded-tl-md select-text border-t border-l border-border bg-bg">
          {page === 'pipelines' && <PipelinesEmpty />}
          {page === 'agents' && <AgentsPage />}
          {page === 'environment' && <EnvironmentPage />}
        </main>
      </div>
    </TooltipProvider>
  );
}
