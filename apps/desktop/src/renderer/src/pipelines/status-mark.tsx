import { Check } from 'lucide-react';
import { StatusDot } from '@/components/status-dot';
import { cn } from '@/lib/utils';
import type { Mark } from './describe';

/**
 * The status dot, or a check once something finished well (DESIGN.md: a running item pulses, a finished one shows a
 * check). Both sit in one 14px box and cross-fade, so a step turning done never shifts its row.
 */
export function StatusMark({ mark, className }: { mark: Mark; className?: string }) {
  return (
    <span aria-hidden className={cn('relative inline-flex size-3.5 shrink-0 items-center justify-center', className)}>
      <StatusDot
        tone={mark.tone}
        pulse={!mark.done && mark.pulse === true}
        className={cn('transition-opacity duration-180 ease-out', mark.done && 'opacity-0')}
      />
      <Check
        className={cn(
          'absolute inset-0 size-3.5 text-status-running transition-opacity duration-180 ease-out',
          !mark.done && 'opacity-0',
        )}
        strokeWidth={2}
      />
    </span>
  );
}
