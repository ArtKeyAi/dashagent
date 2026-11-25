import type { ComponentProps } from 'react';
import { cn } from '../lib/utils';

const variants = {
  default: 'bg-bg-muted text-fg-secondary',
  /** Inside a tooltip. */
  inverse: 'bg-inverse-bg-hover text-inverse-fg',
  /** Inside a button: follows the button's own text colour, enabled or disabled. */
  inherit: 'bg-current/15 text-current',
};

/** A keyboard hint. */
export function Kbd({
  className,
  variant = 'default',
  ...props
}: ComponentProps<'kbd'> & { variant?: keyof typeof variants }) {
  return (
    <kbd
      className={cn(
        'inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-xs px-1 font-sans text-caption',
        variants[variant],
        className,
      )}
      {...props}
    />
  );
}
