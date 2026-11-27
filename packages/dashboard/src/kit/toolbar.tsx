import { cn, Input } from '@dashagent/ui';
import type { KeyboardEvent, ReactNode } from 'react';
import { SearchIcon, XIcon } from './icons';

/**
 * The row above a page's table or list for its search and filters, in that order. `end` sits at the far right (a count,
 * an export). It wraps on narrow frames instead of squeezing its controls.
 */
export function Toolbar({ children, end, className }: { children: ReactNode; end?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex min-w-0 flex-wrap items-center gap-2', className)}>
      {children}
      {end && <div className="ml-auto flex shrink-0 items-center gap-2">{end}</div>}
    </div>
  );
}

/**
 * A search field: the magnifier, what you typed, and a clear button once there's text. Escape clears it. Filtering
 * is yours to do with `value` (it changes on every key, so keep the filtering cheap or memoised).
 */
export function SearchInput({
  value,
  onChange,
  placeholder = 'Search',
  label,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  /** For screen readers, when the placeholder doesn't say what's searched. */
  label?: string;
  className?: string;
}) {
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Escape' || !value) return;
    // The first Escape clears the search; the next one is the page's (or the app's).
    event.preventDefault();
    event.stopPropagation();
    onChange('');
  };
  return (
    <div className={cn('relative w-full min-w-0 sm:w-72', className)}>
      <SearchIcon aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-fg-tertiary" />
      <Input
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        aria-label={label ?? placeholder}
        autoComplete="off"
        className="pr-8 pl-8"
      />
      {value && (
        <button
          type="button"
          aria-label="Clear the search"
          onClick={() => onChange('')}
          className="absolute top-1/2 right-1 flex size-6 -translate-y-1/2 items-center justify-center rounded-xs text-fg-tertiary transition-colors duration-120 ease-out hover:bg-bg-muted hover:text-fg"
        >
          <XIcon aria-hidden className="size-3.5" />
        </button>
      )}
    </div>
  );
}
