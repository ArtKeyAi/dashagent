import { Check, ChevronDown } from 'lucide-react';
import { Select as SelectPrimitive } from 'radix-ui';
import type { ComponentProps, ReactNode } from 'react';
import { cn } from '../lib/utils';

export const Select = SelectPrimitive.Root;
export const SelectValue = SelectPrimitive.Value;
export const SelectGroup = SelectPrimitive.Group;

export function SelectTrigger({
  className,
  children,
  invalid,
  ...props
}: ComponentProps<typeof SelectPrimitive.Trigger> & { invalid?: boolean }) {
  return (
    <SelectPrimitive.Trigger
      aria-invalid={invalid || undefined}
      className={cn(
        'flex h-8 w-full min-w-0 items-center justify-between gap-2 rounded-sm border border-border-strong bg-bg pr-2 pl-2.5 text-left text-body text-fg transition-colors duration-120 ease-out enabled:hover:bg-bg-muted disabled:text-fg-disabled aria-invalid:border-status-failed data-placeholder:text-fg-tertiary [&>span]:truncate',
        className,
      )}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon asChild>
        <ChevronDown className="size-4 shrink-0 text-fg-tertiary" strokeWidth={1.75} aria-hidden />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
}

export function SelectContent({
  className,
  children,
  instant,
  ...props
}: ComponentProps<typeof SelectPrimitive.Content> & { instant?: boolean }) {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Content
        position="popper"
        sideOffset={4}
        collisionPadding={8}
        data-instant={instant || undefined}
        className={cn(
          'layer no-drag z-50 max-h-(--radix-select-content-available-height) min-w-(--radix-select-trigger-width) max-w-[min(480px,calc(100vw-16px))] origin-(--radix-select-content-transform-origin) overflow-hidden rounded-md border border-border bg-bg text-fg shadow-layer',
          className,
        )}
        {...props}
      >
        <SelectPrimitive.Viewport className="max-h-80 p-1">{children}</SelectPrimitive.Viewport>
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  );
}

export function SelectItem({
  className,
  children,
  description,
  ...props
}: ComponentProps<typeof SelectPrimitive.Item> & { description?: ReactNode }) {
  return (
    <SelectPrimitive.Item
      className={cn(
        'relative flex min-h-8 items-center rounded-sm py-1.5 pr-8 pl-2 text-body text-fg outline-none select-none data-disabled:text-fg-disabled data-highlighted:bg-bg-muted',
        className,
      )}
      {...props}
    >
      <span className="min-w-0 [overflow-wrap:anywhere]">
        <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
        {description && <span className="block text-caption text-fg-tertiary">{description}</span>}
      </span>
      <SelectPrimitive.ItemIndicator className="absolute top-1/2 right-2 -translate-y-1/2">
        <Check className="size-4" strokeWidth={1.75} aria-hidden />
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  );
}

export function SelectSeparator() {
  return <SelectPrimitive.Separator className="-mx-1 my-1 h-px bg-border" />;
}
