import { BookOpenText, CalendarClock, Layers, MessageSquare, Settings, SquareTerminal, Workflow, type LucideIcon } from 'lucide-react';
import { platform } from '@/lib/api';
import { cn } from '@dashagent/ui';

export type Page = 'pipelines' | 'schedules' | 'chat' | 'agents' | 'environment' | 'context' | 'settings';

/** The main pages, in order: Ctrl+1 to Ctrl+6 (⌘ on macOS). Context (M6c) comes last, so the earlier shortcuts keep their keys. */
export const pages: Array<{ id: Page; label: string; icon: LucideIcon }> = [
  { id: 'pipelines', label: 'Pipelines', icon: Workflow },
  { id: 'schedules', label: 'Schedules', icon: CalendarClock },
  { id: 'chat', label: 'Chat', icon: MessageSquare },
  { id: 'agents', label: 'Agents', icon: SquareTerminal },
  { id: 'environment', label: 'Environment', icon: Layers },
  { id: 'context', label: 'Context', icon: BookOpenText },
];

/** The app's own settings sit at the bottom of the sidebar, apart from the pages: Ctrl+, (⌘, on macOS). */
export const settingsPage = { id: 'settings' as const, label: 'Settings', icon: Settings };

const shortcutKey = platform === 'darwin' ? '⌘' : 'Ctrl+';

/** The 240px sidebar. Its top row is part of the integrated top bar, so it drags the window too. */
export function Sidebar({ page, onNavigate }: { page: Page; onNavigate: (page: Page) => void }) {
  return (
    <aside className="row-span-2 flex min-h-0 flex-col">
      {/* On macOS the traffic lights sit at the left of this row. */}
      <div className={cn('drag flex h-11 shrink-0 items-center pr-4', platform === 'darwin' ? 'pl-20' : 'pl-4')}>
        <span className="text-body font-semibold tracking-[-0.01em] text-fg">Dashagent</span>
      </div>
      <nav aria-label="Main" className="flex min-h-0 flex-1 flex-col gap-0.5 px-2 pt-2 pb-2">
        {pages.map(({ id, label, icon }, index) => (
          <NavItem key={id} label={label} icon={icon} current={id === page} shortcut={`${shortcutKey}${index + 1}`} onClick={() => onNavigate(id)} />
        ))}
        <div className="mt-auto">
          <NavItem
            label={settingsPage.label}
            icon={settingsPage.icon}
            current={page === 'settings'}
            shortcut={`${shortcutKey},`}
            onClick={() => onNavigate('settings')}
          />
        </div>
      </nav>
    </aside>
  );
}

function NavItem({ label, icon: Icon, current, shortcut, onClick }: { label: string; icon: LucideIcon; current: boolean; shortcut: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-current={current ? 'page' : undefined}
      title={`${label} (${shortcut})`}
      onClick={onClick}
      className={cn(
        'flex h-8 w-full items-center gap-2 rounded-sm px-2 text-body font-medium transition-colors duration-150 ease-out',
        current ? 'bg-bg-emphasis text-fg' : 'text-fg-secondary hover:bg-bg-muted hover:text-fg',
      )}
    >
      <Icon className="size-4 shrink-0" strokeWidth={1.75} aria-hidden />
      {label}
    </button>
  );
}
