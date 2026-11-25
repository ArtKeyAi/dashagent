import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { StatusDot } from '@/components/status-dot';
import { cn } from '@/lib/utils';

/**
 * A one-line message under the thing it's about: "A terminal window opened", or what went wrong.
 * A failure gets the red dot; everything else stays grey (DESIGN.md: the One Red Thing Rule).
 */
export function Notice({
  tone = 'neutral',
  icon: Icon,
  children,
  action,
  className,
}: {
  tone?: 'neutral' | 'failed';
  icon?: LucideIcon;
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      role={tone === 'failed' ? 'alert' : 'status'}
      className={cn('appear flex min-w-0 items-start gap-2 text-caption text-fg-secondary', className)}
    >
      {tone === 'failed' ? (
        <StatusDot tone="failed" className="mt-1" />
      ) : (
        Icon && <Icon className="mt-px size-3.5 shrink-0 text-fg-tertiary" strokeWidth={1.75} aria-hidden />
      )}
      <div className="max-h-32 min-w-0 flex-1 overflow-y-auto whitespace-pre-line select-text [overflow-wrap:anywhere]">
        {children}
      </div>
      {action}
    </div>
  );
}
