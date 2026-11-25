import { Popover as PopoverPrimitive } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from '../lib/utils';

export const Popover = PopoverPrimitive.Root;
export const PopoverTrigger = PopoverPrimitive.Trigger;

type PopoverContentProps = ComponentProps<typeof PopoverPrimitive.Content> & {
  /** Opened or closed from the keyboard: appear and leave without animation. */
  instant?: boolean;
};

export function PopoverContent({ className, instant, sideOffset = 6, ...props }: PopoverContentProps) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        sideOffset={sideOffset}
        collisionPadding={8}
        data-instant={instant || undefined}
        className={cn(
          'layer z-50 origin-(--radix-popover-content-transform-origin) rounded-md border border-border bg-bg text-fg shadow-layer outline-none',
          className,
        )}
        {...props}
      />
    </PopoverPrimitive.Portal>
  );
}
