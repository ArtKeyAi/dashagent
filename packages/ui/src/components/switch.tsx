import { Switch as SwitchPrimitive } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from '../lib/utils';

/**
 * An on/off toggle. On uses the inverse fill (DESIGN.md: the active state of a toggle); the thumb is a small square,
 * because status dots are the only round shapes. The thumb slides on a transition, so a quick double toggle reverses.
 */
export function Switch({ className, ...props }: ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      className={cn(
        'peer inline-flex h-4 w-7 shrink-0 items-center rounded-xs border border-border-strong bg-bg-emphasis transition-colors duration-120 ease-out data-[state=checked]:border-inverse-bg data-[state=checked]:bg-inverse-bg disabled:border-border disabled:bg-bg-subtle',
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb className="block size-2.5 translate-x-[2px] rounded-[2px] bg-fg-tertiary transition-transform duration-180 ease-out data-[state=checked]:translate-x-[14px] data-[state=checked]:bg-inverse-fg in-disabled:bg-fg-disabled motion-reduce:transition-none" />
    </SwitchPrimitive.Root>
  );
}
