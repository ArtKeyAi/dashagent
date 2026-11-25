import type { ReactNode } from 'react';

/** A section's heading, one line on what belongs in it, and its actions on the right. */
export function SectionHeader({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="max-w-[640px] min-w-0">
        <h2 className="text-title-sm text-fg">{title}</h2>
        <p className="mt-0.5 text-body text-fg-secondary">{children}</p>
      </div>
      {actions && <div className="ml-auto flex shrink-0 items-center gap-2">{actions}</div>}
    </header>
  );
}

/** Tooltip text with its shortcut. */
export function ShortcutHint({ label, keys }: { label: string; keys: ReactNode }) {
  return (
    <span className="flex items-center gap-2">
      {label}
      {keys}
    </span>
  );
}
