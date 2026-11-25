import { Check, ChevronDown, Search } from 'lucide-react';
import { Popover as PopoverPrimitive } from 'radix-ui';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { formatCount, plural } from '../lib/intl';
import { useInstant } from '../lib/use-instant';
import { cn } from '../lib/utils';

export interface ComboboxOption {
  value: string;
  label: string;
  description?: string | null;
}

// Short lists open as a plain list; long ones (a provider's few hundred models) get a filter field.
const SEARCH_FROM = 9;

/**
 * A select for long lists: type to filter (every word must match), arrows to move, Enter to pick.
 * Looks like `SelectTrigger` closed, and opens as a floating layer from the trigger.
 */
export function Combobox({
  id,
  value,
  onValueChange,
  options,
  placeholder,
  searchLabel = 'Filter',
  noun = ['option', 'options'],
  invalid,
}: {
  id?: string;
  value: string;
  onValueChange: (value: string) => void;
  options: ComboboxOption[];
  placeholder: string;
  searchLabel?: string;
  /** What the options are, for the count: ["model", "models"]. */
  noun?: [string, string];
  invalid?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listId = useId();
  const list = useRef<HTMLDivElement>(null);
  const instant = useInstant();
  const selected = options.find((option) => option.value === value) ?? null;
  const searchable = options.length >= SEARCH_FROM;

  const matches = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length === 0) return options;
    return options.filter((option) => {
      const text = `${option.label} ${option.value}`.toLowerCase();
      return words.every((word) => text.includes(word));
    });
  }, [options, query]);

  // Keep the highlighted option in view while moving with the keyboard.
  useEffect(() => {
    if (open) list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) {
      setQuery('');
      setActive(Math.max(0, options.findIndex((option) => option.value === value)));
    }
  };

  const choose = (option: ComboboxOption) => {
    onValueChange(option.value);
    setOpen(false);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    instant.setInstant(true);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((current) => Math.min(Math.max(current + step, 0), Math.max(matches.length - 1, 0)));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const option = matches[active];
      if (option) choose(option);
    }
  };

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <PopoverPrimitive.Trigger asChild>
        <button
          id={id}
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-haspopup="listbox"
          aria-controls={open ? listId : undefined}
          aria-invalid={invalid || undefined}
          className="flex h-8 w-full min-w-0 items-center justify-between gap-2 rounded-sm border border-border-strong bg-bg pr-2 pl-2.5 text-left text-body text-fg transition-colors duration-120 ease-out hover:bg-bg-muted aria-invalid:border-status-failed"
          {...instant.trigger}
        >
          <span className={cn('min-w-0 truncate', !selected && 'text-fg-tertiary')} title={selected?.label}>
            {selected?.label ?? placeholder}
          </span>
          <ChevronDown className="size-4 shrink-0 text-fg-tertiary" strokeWidth={1.75} aria-hidden />
        </button>
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="start"
          sideOffset={4}
          collisionPadding={8}
          data-instant={instant.instant || undefined}
          onEscapeKeyDown={() => instant.setInstant(true)}
          onPointerDownOutside={() => instant.setInstant(false)}
          onKeyDown={searchable ? undefined : onKeyDown}
          className="layer no-drag z-50 flex max-h-(--radix-popover-content-available-height) w-(--radix-popover-trigger-width) max-w-[min(520px,calc(100vw-16px))] min-w-72 origin-(--radix-popover-content-transform-origin) flex-col overflow-hidden rounded-md border border-border bg-bg text-fg shadow-layer outline-none"
        >
          {searchable && (
            <div className="relative shrink-0 border-b border-border">
              <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-fg-tertiary" strokeWidth={1.75} aria-hidden />
              <input
                autoFocus
                role="combobox"
                aria-label={searchLabel}
                aria-expanded
                aria-controls={listId}
                aria-activedescendant={matches[active] ? `${listId}-${active}` : undefined}
                value={query}
                spellCheck={false}
                placeholder={`${searchLabel}…`}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setActive(0);
                }}
                onKeyDown={onKeyDown}
                className="h-9 w-full bg-transparent pr-3 pl-9 text-body text-fg outline-none placeholder:text-fg-tertiary"
              />
            </div>
          )}
          <div ref={list} id={listId} role="listbox" aria-label={searchLabel} className="max-h-72 min-h-0 overflow-y-auto p-1">
            {matches.length === 0 ? (
              <p className="px-2 py-6 text-center text-caption text-fg-tertiary [overflow-wrap:anywhere]">
                Nothing matches “{query.trim()}”.
              </p>
            ) : (
              matches.map((option, index) => (
                <div
                  key={option.value}
                  id={`${listId}-${index}`}
                  role="option"
                  aria-selected={option.value === value}
                  data-index={index}
                  data-active={index === active || undefined}
                  onPointerMove={() => active !== index && setActive(index)}
                  onClick={() => choose(option)}
                  className="relative flex min-h-8 items-center rounded-sm py-1.5 pr-8 pl-2 text-body text-fg select-none data-active:bg-bg-muted"
                >
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    {option.label}
                    {option.description && <span className="block text-caption text-fg-tertiary">{option.description}</span>}
                  </span>
                  {option.value === value && (
                    <Check className="absolute top-1/2 right-2 size-4 -translate-y-1/2" strokeWidth={1.75} aria-hidden />
                  )}
                </div>
              ))
            )}
          </div>
          {searchable && (
            <p className="shrink-0 border-t border-border px-3 py-1.5 text-caption text-fg-tertiary tabular-nums" aria-live="polite">
              {matches.length === options.length
                ? plural(options.length, noun[0], noun[1])
                : `${formatCount(matches.length)} of ${formatCount(options.length)}`}
            </p>
          )}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
