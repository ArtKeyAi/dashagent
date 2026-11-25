import { cva, type VariantProps } from 'class-variance-authority';
import type { ComponentProps } from 'react';
import { cn } from '../lib/utils';

// DESIGN.md buttons. Hover changes the fill only; disabled drops to fg-disabled with no hover and no press.
const buttonVariants = cva(
  'pressable no-drag inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-sm text-body font-medium disabled:text-fg-disabled [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        primary: 'bg-inverse-bg text-inverse-fg enabled:hover:bg-inverse-bg-hover disabled:bg-bg-emphasis',
        secondary: 'border border-border-strong bg-bg text-fg enabled:hover:bg-bg-muted',
        ghost: 'text-fg-secondary enabled:hover:bg-bg-muted enabled:hover:text-fg',
      },
      size: {
        sm: 'h-7 px-2.5',
        md: 'h-8 px-3',
      },
    },
    compoundVariants: [{ variant: 'ghost', class: 'px-2' }],
    defaultVariants: { variant: 'secondary', size: 'md' },
  },
);

export type ButtonProps = ComponentProps<'button'> & VariantProps<typeof buttonVariants>;

export function Button({ className, variant, size, type = 'button', ...props }: ButtonProps) {
  return <button type={type} className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}
