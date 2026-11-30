import { LoaderCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button, type ButtonProps } from './button';
import { cn } from '../lib/utils';

export function Spinner({ className, label }: { className?: string; label?: string }) {
  return (
    <LoaderCircle
      className={cn('size-3.5 shrink-0 animate-spin', className)}
      strokeWidth={1.75}
      aria-hidden={label ? undefined : true}
      aria-label={label}
    />
  );
}

/**
 * A button label that swaps for a 14px spinner while `loading`, keeping its width (DESIGN.md buttons).
 * Both sit in one grid cell, so the button never resizes. The label goes transparent, not hidden, so the button keeps
 * its accessible name while it loads.
 */
export function LoadingLabel({ loading, children }: { loading: boolean; children: ReactNode }) {
  return (
    <span className="grid place-items-center">
      <span className={cn('col-start-1 row-start-1 inline-flex items-center gap-1.5', loading && 'opacity-0')}>
        {children}
      </span>
      {loading && <Spinner className="col-start-1 row-start-1" />}
    </span>
  );
}

/**
 * A button that runs something. While `loading` it keeps its colours and width and shows the spinner; it isn't
 * `disabled` (which would grey out an inverse button mid-action), it just ignores clicks.
 */
export function LoadingButton({ loading, onClick, className, children, ...props }: ButtonProps & { loading: boolean }) {
  return (
    <Button
      aria-disabled={loading || undefined}
      aria-busy={loading || undefined}
      onClick={loading ? undefined : onClick}
      className={cn(loading && 'pointer-events-none', className)}
      {...props}
    >
      <LoadingLabel loading={loading}>{children}</LoadingLabel>
    </Button>
  );
}
