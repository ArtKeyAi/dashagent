import { Layers, MessageSquare, SquareTerminal, Workflow, type LucideIcon } from 'lucide-react';
import { platform } from '@/lib/api';
import { cn } from '@dashagent/ui';

export type Page = 'pipelines' | 'chat' | 'agents' | 'environment';

export const pages: Array<{ id: Page; label: string; icon: LucideIcon }> = [
  { id: 'pipelines', label: 'Pipelines', icon: Workflow },
  { id: 'chat', label: 'Chat', icon: MessageSquare },
  { id: 'agents', label: 'Agents', icon: SquareTerminal },
  { id: 'environment', label: 'Environment', icon: Layers },
];

const shortcutKey = platform === 'darwin' ? '⌘' : 'Ctrl+';

/** The 240px sidebar. Its top row is part of the integrated top bar, so it drags the window too. */
export function Sidebar({ page, onNavigate }: { page: Page; onNavigate: (page: Page) => void }) {
  return (
    <aside className="row-span-2 flex min-h-0 flex-col">
      {/* On macOS the traffic lights sit at the left of this row. */}
      <div className={cn('drag flex h-11 shrink-0 items-center pr-4', platform === 'darwin' ? 'pl-20' : 'pl-4')}>
        <span className="text-body font-semibold tracking-[-0.01em] text-fg">Dashagent</span>
      </div>
      <nav aria-label="Main" className="flex flex-col gap-0.5 px-2 pt-2">
        {pages.map(({ id, label, icon: Icon }, index) => {
          const current = id === page;
          return (
            <button
              key={id}
              type="button"
              aria-current={current ? 'page' : undefined}
              title={`${label} (${shortcutKey}${index + 1})`}
              onClick={() => onNavigate(id)}
              className={cn(
                'flex h-8 items-center gap-2 rounded-sm px-2 text-body font-medium transition-colors duration-150 ease-out',
                current ? 'bg-bg-emphasis text-fg' : 'text-fg-secondary hover:bg-bg-muted hover:text-fg',
              )}
            >
              <Icon className="size-4 shrink-0" strokeWidth={1.75} aria-hidden />
              {label}
            </button>
          );
        })}
      </nav>
    </aside>
  );
}
