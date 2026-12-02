import { Tabs as TabsPrimitive, ToggleGroup as ToggleGroupPrimitive } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from '../lib/utils';

// Tabs follow the sidebar items: ghost by default, `bg-emphasis` when active. Switching is instant (a frequent action).
export const Tabs = TabsPrimitive.Root;
export const TabsContent = TabsPrimitive.Content;

export function TabsList({ className, ...props }: ComponentProps<typeof TabsPrimitive.List>) {
  return <TabsPrimitive.List className={cn('flex items-center gap-1', className)} {...props} />;
}

export function TabsTrigger({ className, ...props }: ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      className={cn(
        'flex h-8 items-center gap-2 rounded-sm px-2.5 text-body font-medium whitespace-nowrap text-fg-secondary hover:bg-bg-muted hover:text-fg data-[state=active]:bg-bg-emphasis data-[state=active]:text-fg [&_svg]:size-4 [&_svg]:shrink-0',
        className,
      )}
      // The dashboard kit's Tabs finds a tab by its value (a tab kept across a reload must still exist).
      data-value={props.value}
      {...props}
    />
  );
}

export type SegmentedProps<T extends string> = {
  value: T;
  onValueChange: (value: T) => void;
  options: Array<{ value: T; label: string }>;
  className?: string;
  disabled?: boolean;
  'aria-label': string;
};

/** A one-of-several picker (a mode, a binding kind). Arrow keys move between options. */
export function Segmented<T extends string>({
  value,
  onValueChange,
  options,
  className,
  disabled,
  ...props
}: SegmentedProps<T>) {
  return (
    <ToggleGroupPrimitive.Root
      type="single"
      value={value}
      disabled={disabled}
      onValueChange={(next) => next && onValueChange(next as T)}
      className={cn('inline-flex h-8 items-center gap-0.5 rounded-sm border border-border-strong bg-bg p-0.5', className)}
      {...props}
    >
      {options.map((option) => (
        <ToggleGroupPrimitive.Item
          key={option.value}
          value={option.value}
          className="h-6 rounded-xs px-2 text-label whitespace-nowrap text-fg-secondary transition-colors duration-120 ease-out enabled:hover:text-fg disabled:text-fg-disabled data-[state=on]:bg-bg-emphasis data-[state=on]:text-fg"
        >
          {option.label}
        </ToggleGroupPrimitive.Item>
      ))}
    </ToggleGroupPrimitive.Root>
  );
}
