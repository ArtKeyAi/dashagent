import type { ComponentProps } from 'react';
import { cn } from '../lib/utils';

// DESIGN.md inputs: 32px, `bg` with a `border-strong` outline, placeholder in `fg-tertiary`. Errors turn the outline red.
const fieldClass =
  'w-full min-w-0 rounded-sm border border-border-strong bg-bg text-body text-fg select-text placeholder:text-fg-tertiary aria-invalid:border-status-failed disabled:bg-bg-subtle disabled:text-fg-disabled';

export function Input({ className, invalid, ...props }: ComponentProps<'input'> & { invalid?: boolean }) {
  return (
    <input
      aria-invalid={invalid || undefined}
      className={cn(fieldClass, 'h-8 px-2.5', className)}
      spellCheck={false}
      {...props}
    />
  );
}

export function Textarea({ className, invalid, ...props }: ComponentProps<'textarea'> & { invalid?: boolean }) {
  return (
    <textarea
      aria-invalid={invalid || undefined}
      className={cn(fieldClass, 'block min-h-20 resize-y px-2.5 py-1.5', className)}
      {...props}
    />
  );
}
