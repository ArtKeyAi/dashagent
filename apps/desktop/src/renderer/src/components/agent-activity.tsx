import { cn, Kbd, StatusDot, Tooltip, TooltipContent, TooltipTrigger } from '@dashagent/ui';
import { toggleAgentsPanel } from '@/components/agents-panel';
import { shortcutKey } from '@/components/sidebar';
import { useActivity, useWaitingRuns } from '@/components/use-activity';
import { useAgentsPanel } from '@/lib/agents-panel';

/**
 * The top bar's agents button, at its right end: how many agents are working, and it opens the Agents panel (Ctrl+J).
 * It stays while a run waits for you, so the panel is one click away, and while the panel is open. Hidden otherwise.
 */
export function AgentActivity() {
  const items = useActivity() ?? [];
  const waiting = useWaitingRuns().length;
  const { open } = useAgentsPanel();
  const count = items.length;

  // At zero it takes no room, so page titles keep the whole bar at the minimum window width.
  if (count === 0 && waiting === 0 && !open) return null;

  const label = count > 0 ? `${count} ${count === 1 ? 'agent' : 'agents'} working` : 'Agents';
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-expanded={open}
          aria-controls="agents-panel"
          onClick={(event) => toggleAgentsPanel(event.detail === 0)}
          className={cn(
            'pressable no-drag flex h-7 items-center gap-2 rounded-sm px-2 text-body text-fg-secondary tabular-nums transition-opacity duration-180 ease-out hover:bg-bg-muted hover:text-fg aria-expanded:bg-bg-emphasis aria-expanded:text-fg starting:opacity-0',
          )}
        >
          {count > 0 && <StatusDot tone="running" pulse />}
          {label}
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" align="end" className="flex items-center gap-2">
        {open ? 'Hide agents' : 'Show agents'} <Kbd variant="inverse">{shortcutKey}J</Kbd>
      </TooltipContent>
    </Tooltip>
  );
}
