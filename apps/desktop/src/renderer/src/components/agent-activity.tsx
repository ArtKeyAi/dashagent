import type { ActivityItem } from '@dashagent/types';
import { useEffect, useState } from 'react';
import { cn, Popover, PopoverContent, PopoverTrigger, StatusDot } from '@dashagent/ui';
import { call, listen } from '@/lib/data';
import { formatDuration } from '@/lib/format';

const kinds: Record<ActivityItem['kind'], string> = {
  step: 'Run',
  coordinator: 'Orchestrator',
  chat: 'Chat',
  test: 'Agent test',
  import: 'Import',
  edit: 'Dashboard edit',
  suggestion: 'Suggesting an update',
  learning: 'Learning',
};

const agentNames: Record<ActivityItem['agentId'], string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  opencode: 'OpenCode',
  antigravity: 'Antigravity',
};

/**
 * How many agents are working right now, across steps, orchestrators, chats, jobs and agent tests, each with its model's
 * name (M6b). Hidden at zero.
 */
export function AgentActivity() {
  const [items, setItems] = useState<ActivityItem[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const stop = listen((event) => {
      if (event.name === 'activity.changed') setItems(event.payload);
    });
    call('activity.list', {}).then(setItems, () => {});
    return stop;
  }, []);

  // Durations in the open popover tick once a second.
  useEffect(() => {
    if (!open) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [open]);

  const count = items.length;
  const shown = count > 0;
  // At zero it takes no room, so page titles keep the whole bar at the minimum window width.
  if (!shown) return null;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`${count} ${count === 1 ? 'agent' : 'agents'} working`}
          className={cn(
            'pressable no-drag flex h-7 items-center gap-2 rounded-sm px-2 text-body text-fg-secondary tabular-nums hover:bg-bg-muted hover:text-fg aria-expanded:bg-bg-emphasis aria-expanded:text-fg transition-opacity duration-180 ease-out starting:opacity-0',
          )}
        >
          <StatusDot tone="running" pulse />
          {count} {count === 1 ? 'agent' : 'agents'} working
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-1">
        <ul aria-label="Agents working">
          {items.map((item) => (
            <li key={item.id} className="flex items-center gap-3 rounded-sm px-2 py-1.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-body text-fg" title={item.label}>
                  {item.label}
                </p>
                <p className="truncate text-caption text-fg-tertiary">
                  {kinds[item.kind]} · {item.modelLabel ? `${item.modelLabel} on ${agentNames[item.agentId]}` : agentNames[item.agentId]}
                </p>
              </div>
              <span className="shrink-0 text-caption text-fg-tertiary tabular-nums">{formatDuration(now - item.since)}</span>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
