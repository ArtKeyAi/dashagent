import { DropdownMenu as MenuPrimitive } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from '../lib/utils';

export const DropdownMenu = MenuPrimitive.Root;
export const DropdownMenuTrigger = MenuPrimitive.Trigger;

export function DropdownMenuContent({
  className,
  instant,
  sideOffset = 4,
  ...props
}: ComponentProps<typeof MenuPrimitive.Content> & { instant?: boolean }) {
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Content
        sideOffset={sideOffset}
        collisionPadding={8}
        data-instant={instant || undefined}
        className={cn(
          'layer no-drag z-50 min-w-48 origin-(--radix-dropdown-menu-content-transform-origin) rounded-md border border-border bg-bg p-1 text-fg shadow-layer outline-none',
          className,
        )}
        {...props}
      />
    </MenuPrimitive.Portal>
  );
}

export function DropdownMenuItem({ className, ...props }: ComponentProps<typeof MenuPrimitive.Item>) {
  return (
    <MenuPrimitive.Item
      className={cn(
        'flex h-8 items-center gap-2 rounded-sm px-2 text-body text-fg outline-none select-none data-disabled:text-fg-disabled data-highlighted:bg-bg-muted [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-fg-secondary',
        className,
      )}
      {...props}
    />
  );
}

export function DropdownMenuSeparator() {
  return <MenuPrimitive.Separator className="-mx-1 my-1 h-px bg-border" />;
}
