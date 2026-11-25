import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../lib/utils';

/** DESIGN.md empty state: what belongs here, why it's empty, and the action that fills it. */
export function EmptyState({
  icon: Icon,
  title,
  children,
  action,
  className,
}: {
  icon: LucideIcon;
  title: string;
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex justify-center px-6 py-12', className)}>
      <div className="flex max-w-[400px] flex-col items-center text-center">
        <Icon className="size-5 text-fg-tertiary" strokeWidth={1.75} aria-hidden />
        <h2 className="mt-4 text-title-sm text-balance text-fg">{title}</h2>
        <div className="mt-1 text-body text-balance text-fg-secondary [overflow-wrap:anywhere]">{children}</div>
        {action && <div className="mt-6 flex flex-col items-center gap-2">{action}</div>}
      </div>
    </div>
  );
}
