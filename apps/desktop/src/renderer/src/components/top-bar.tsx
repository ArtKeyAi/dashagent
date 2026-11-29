import type { CSSProperties, ReactNode } from 'react';
import { AttentionButton } from '@/attention/attention-button';
import { AgentActivity } from '@/components/agent-activity';
import { OrchestratorStatus } from '@/components/orchestrator-status';
import { platform } from '@/lib/api';
import { cn } from '@dashagent/ui';

// On Windows and Linux the OS draws the window controls over the right end of the bar. The Window Controls Overlay
// env() values give the free area; without an overlay (macOS) they fall back to the full width, so nothing is reserved.
const clearWindowControls: CSSProperties = {
  paddingRight: 'calc(100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, 100vw) + 8px)',
};

/** The integrated top bar over the work area: page title on the left; on the right, what waits for you, agents at work and the orchestrator. */
export function TopBar({
  title,
  leading,
  windowEdge = false,
}: {
  title: ReactNode;
  /** Before the title: the sidebar toggle while a dashboard is open. */
  leading?: ReactNode;
  /** M6e: the bar starts at the window's left edge (Full window, a suite's own window): on macOS it clears the traffic lights. */
  windowEdge?: boolean;
}) {
  return (
    <header className={cn('drag flex h-11 min-w-0 items-center justify-between gap-4', windowEdge && platform === 'darwin' ? 'pl-20' : 'pl-6')} style={clearWindowControls}>
      <div className="flex min-w-0 items-center gap-3">
        {leading}
        {typeof title === 'string' ? <h1 className="truncate text-body font-medium text-fg">{title}</h1> : title}
      </div>
      <div className="flex shrink-0 items-center gap-4">
        <AttentionButton />
        <AgentActivity />
        <OrchestratorStatus />
      </div>
    </header>
  );
}
