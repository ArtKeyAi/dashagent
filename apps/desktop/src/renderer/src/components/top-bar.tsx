import type { CSSProperties } from 'react';
import { OrchestratorStatus } from '@/components/orchestrator-status';

// On Windows and Linux the OS draws the window controls over the right end of the bar. The Window Controls Overlay
// env() values give the free area; without an overlay (macOS) they fall back to the full width, so nothing is reserved.
const clearWindowControls: CSSProperties = {
  paddingRight: 'calc(100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, 100vw) + 8px)',
};

/** The integrated top bar over the work area: page title on the left, global status on the right. */
export function TopBar({ title }: { title: string }) {
  return (
    <header className="drag flex h-11 min-w-0 items-center justify-between gap-4 pl-6" style={clearWindowControls}>
      <h1 className="truncate text-body font-medium text-fg">{title}</h1>
      <OrchestratorStatus />
    </header>
  );
}
