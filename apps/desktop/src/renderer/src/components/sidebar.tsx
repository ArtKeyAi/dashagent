import { Workflow } from 'lucide-react';
import { platform } from '@/lib/api';
import { cn } from '@/lib/utils';

/** The 240px sidebar. Its top row is part of the integrated top bar, so it drags the window too. */
export function Sidebar() {
  return (
    <aside className="row-span-2 flex min-h-0 flex-col">
      {/* On macOS the traffic lights sit at the left of this row. */}
      <div className={cn('drag flex h-11 shrink-0 items-center pr-4', platform === 'darwin' ? 'pl-20' : 'pl-4')}>
        <span className="text-body font-semibold tracking-[-0.01em] text-fg">Dashagent</span>
      </div>
      <nav aria-label="Main" className="flex flex-col gap-0.5 px-2 pt-2">
        <button
          type="button"
          aria-current="page"
          className="flex h-8 items-center gap-2 rounded-sm bg-bg-emphasis px-2 text-body font-medium text-fg"
        >
          <Workflow className="size-4 shrink-0" strokeWidth={1.75} aria-hidden />
          Pipelines
        </button>
      </nav>
    </aside>
  );
}
