import type { ComponentProps } from 'react';
import { cn } from '../lib/utils';

/** A small neutral marker, such as "Default". Never coloured: it carries no state. */
export function Badge({ className, ...props }: ComponentProps<'span'>) {
  return (
    <span
      className={cn(
        'inline-flex h-5 shrink-0 items-center rounded-xs bg-bg-muted px-1.5 text-caption whitespace-nowrap text-fg-secondary',
        className,
      )}
      {...props}
    />
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <span aria-hidden className={cn('block rounded-xs bg-bg-muted', className)} />;
}
