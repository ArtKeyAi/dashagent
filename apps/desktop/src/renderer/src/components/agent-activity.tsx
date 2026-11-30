import { Kbd, StatusDot, Tooltip, TooltipContent, TooltipTrigger } from '@dashagent/ui';
import { toggleAgentsPanel } from '@/components/agents-panel';
import { shortcutKey } from '@/components/sidebar';
import { useActivity } from '@/components/use-activity';
import { useAgentsPanel } from '@/lib/agents-panel';

/**
 * The top bar's agents button, at its right end: it opens the Agents panel (Ctrl+J). While agents work it says how many,
 * with the running dot; otherwise it's a quiet "Agents", so the panel the chat points to is always one click away.
 */
export function AgentActivity() {
  const items = useActivity() ?? [];
  const { open } = useAgentsPanel();
  const count = items.length;
  const label = count > 0 ? `${count} ${count === 1 ? 'agent' : 'agents'} working` : 'Agents';
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-expanded={open}
          aria-controls="agents-panel"
          onClick={(event) => toggleAgentsPanel(event.detail === 0)}
          className="pressable no-drag flex h-7 shrink-0 items-center gap-2 rounded-sm px-2 text-body whitespace-nowrap text-fg-secondary tabular-nums hover:bg-bg-muted hover:text-fg aria-expanded:bg-bg-emphasis aria-expanded:text-fg"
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
