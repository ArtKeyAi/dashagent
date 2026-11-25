import { PipelinesEmpty } from '@/components/pipelines-empty';
import { Sidebar } from '@/components/sidebar';
import { TopBar } from '@/components/top-bar';
import { TooltipProvider } from '@/components/ui/tooltip';

/** The window: sidebar and top bar in `bg-subtle` around the work area in `bg` (DESIGN.md "The shell"). */
export function App() {
  return (
    <TooltipProvider delayDuration={500} skipDelayDuration={300}>
      <div className="grid h-full grid-cols-[240px_minmax(0,1fr)] grid-rows-[44px_minmax(0,1fr)]">
        <Sidebar />
        <TopBar title="Pipelines" />
        <main className="overflow-auto rounded-tl-md select-text border-t border-l border-border bg-bg">
          <PipelinesEmpty />
        </main>
      </div>
    </TooltipProvider>
  );
}
