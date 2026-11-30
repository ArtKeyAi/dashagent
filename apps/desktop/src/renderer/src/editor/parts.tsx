import type { GateKind, GateSpec, SuiteProblem } from '@dashagent/types';
import { Plus, ShieldCheck } from 'lucide-react';
import { motion } from 'motion/react';
import type { ReactNode } from 'react';
import { Badge, Button, cn, Kbd, LoadingButton, Notice, Tooltip, TooltipContent, TooltipTrigger } from '@dashagent/ui';
import { platform } from '@/lib/api';
import { useHotkey } from '@/lib/use-hotkey';
import { formatPrice } from '@/suites/describe';

export const modKey = platform === 'darwin' ? '⌘' : 'Ctrl';

/**
 * A list on the left (240px) and what's picked on the right, each scrolling on its own. The right side holds the
 * floating save bar, so a long form never pushes it out of reach.
 */
export function TwoPane({ list, children, bar, label }: { list: ReactNode; children: ReactNode; bar?: ReactNode; label: string }) {
  return (
    <div className="grid h-full min-h-0 grid-cols-[240px_minmax(0,1fr)]">
      <nav aria-label={label} className="min-h-0 overflow-y-auto border-r border-border px-2 py-3">
        {list}
      </nav>
      <div className="relative min-h-0 min-w-0">
        {children}
        {bar}
      </div>
    </div>
  );
}

/**
 * The right side's scroller: page padding, forms capped at 720px, and room under the last field for the save bar.
 * `layoutScroll` lets a reorder inside it measure rows correctly while it's scrolled.
 */
export function Detail({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <motion.div layoutScroll className="h-full min-h-0 overflow-y-auto">
      <div className={cn('max-w-[720px] px-6 pt-5 pb-24', className)}>{children}</div>
    </motion.div>
  );
}

/** A list's top: what it lists and the button that adds one, with N. */
export function ListHeader({ label, count, action, onAdd }: { label: string; count?: number; action: string; onAdd: () => void }) {
  return (
    <div className="mb-1 flex h-8 items-center justify-between gap-2 pr-0.5 pl-2">
      <h2 className="text-label text-fg">
        {label}
        {count !== undefined && <span className="ml-1.5 font-normal text-fg-tertiary tabular-nums">{count}</span>}
      </h2>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="sm" aria-label={action} className="w-7 px-0" onClick={onAdd}>
            <Plus strokeWidth={1.75} aria-hidden />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" className="flex items-center gap-2">
          {action} <Kbd variant="inverse">N</Kbd>
        </TooltipContent>
      </Tooltip>
    </div>
  );
}

/** One row of a section's list: selected rows fill with `bg-emphasis`, like the sidebar. */
export function ListRow({
  selected,
  onClick,
  title,
  caption,
  aside,
  muted,
}: {
  selected: boolean;
  onClick: () => void;
  title: ReactNode;
  caption?: ReactNode;
  aside?: ReactNode;
  muted?: boolean;
}) {
  return (
    <button
      type="button"
      aria-current={selected || undefined}
      onClick={onClick}
      className={cn(
        'flex w-full min-w-0 items-start gap-2 rounded-sm px-2 py-1.5 text-left transition-colors duration-120 ease-out',
        selected ? 'bg-bg-emphasis' : 'hover:bg-bg-muted',
      )}
    >
      <span className="min-w-0 flex-1">
        <span className={cn('block truncate text-body', selected ? 'font-medium text-fg' : muted ? 'text-fg-tertiary' : 'text-fg')} title={typeof title === 'string' ? title : undefined}>
          {title}
        </span>
        {caption && (
          <span className="block truncate text-caption text-fg-tertiary" title={typeof caption === 'string' ? caption : undefined}>
            {caption}
          </span>
        )}
      </span>
      {aside}
    </button>
  );
}

/** A group heading inside a form. */
export function Group({ title, aside, children, className }: { title: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section aria-label={title} className={cn('mt-8 first:mt-0', className)}>
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h3 className="text-title-sm text-fg">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

/**
 * Floats at the bottom of the pane while there's something to save: Discard, and Save as the screen's one primary,
 * with Ctrl+S. It rises 8px into place; from the keyboard (Ctrl+S) it simply goes.
 */
export function SaveBar({
  dirty,
  saving,
  onSave,
  onDiscard,
  label = 'Unsaved changes',
}: {
  dirty: boolean;
  saving: boolean;
  onSave: () => void;
  onDiscard: () => void;
  label?: string;
}) {
  useHotkey('s', onSave, { mod: true, enabled: dirty && !saving });
  if (!dirty) return null;
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-4 z-10 flex justify-center px-6">
      <div
        role="region"
        aria-label="Save"
        className="pointer-events-auto flex items-center gap-2 rounded-md border border-border bg-bg py-1.5 pr-1.5 pl-3 shadow-layer transition-[opacity,translate] duration-180 ease-out starting:translate-y-2 starting:opacity-0 motion-reduce:starting:translate-y-0"
      >
        <span className="mr-2 text-caption text-fg-secondary">{label}</span>
        <Button size="sm" variant="ghost" disabled={saving} onClick={onDiscard}>
          Discard
        </Button>
        <LoadingButton size="sm" variant="primary" loading={saving} onClick={onSave}>
          Save
          <Kbd variant="inherit">{modKey === '⌘' ? '⌘S' : 'Ctrl S'}</Kbd>
        </LoadingButton>
      </div>
    </div>
  );
}

// The schema's own wording for a limit, in plain words: "name: Too big: expected string to have <=100 characters" reads
// "name: too long, at most 100 characters". The loader's other messages are already its own words.
const schemaWords: Array<[RegExp, string]> = [
  [/Too big: expected string to have <=(\d+) characters?/g, 'too long, at most $1 characters'],
  [/Too small: expected string to have >=1 characters?/g, 'can’t be empty'],
  [/Too small: expected string to have >=(\d+) characters/g, 'too short, at least $1 characters'],
  [/Too big: expected array to have <=(\d+) items?/g, 'too many, at most $1'],
  [/Too big: expected number to be <=(\S+)/g, 'too big, at most $1'],
  [/Too small: expected number to be >=(\S+)/g, 'too small, at least $1'],
];

/** A loader problem's message, with the schema's wording for a limit put plainly. */
export function plainProblem(message: string): string {
  return schemaWords.reduce((text, [pattern, words]) => text.replace(pattern, words), message);
}

/** A refused save's problems as one line, for a dialog's error. */
export const refusalText = (problems: SuiteProblem[]) => problems.map((problem) => plainProblem(problem.message)).join(' ');

/** A refused save: nothing was written, and each problem with its file and line. */
export function ProblemsNotice({ problems, error, className, onOpen }: { problems: SuiteProblem[] | null; error?: string | null; className?: string; onOpen?: (problem: SuiteProblem) => void }) {
  if (error) {
    return (
      <Notice tone="failed" className={className}>
        Couldn’t save: {error}
      </Notice>
    );
  }
  if (!problems || problems.length === 0) return null;
  return (
    <Notice tone="failed" className={className}>
      <span className="text-fg">Nothing was saved.</span> {problems.length === 1 ? 'The suite wouldn’t load with this change:' : 'The suite wouldn’t load with these changes:'}
      {problems.slice(0, 6).map((problem, index) => (
        <span key={index} className="mt-0.5 block">
          {onOpen ? (
            <button type="button" onClick={() => onOpen(problem)} className="font-mono text-fg underline underline-offset-2">
              {problem.file}
              {problem.line !== null && `:${problem.line}`}
            </button>
          ) : (
            <span className="font-mono text-fg">
              {problem.file}
              {problem.line !== null && `:${problem.line}`}
            </span>
          )}{' '}
          {plainProblem(problem.message)}
        </span>
      ))}
      {problems.length > 6 && <span className="mt-0.5 block text-fg-tertiary tabular-nums">and {problems.length - 6} more</span>}
    </Notice>
  );
}

/** A destructive secondary button: the label and icon in the failed hue, never a red fill (DESIGN.md buttons). */
export const destructive = 'text-status-failed enabled:hover:text-status-failed';

const gateWords: Record<GateKind, string> = { approval: 'Asks first', money: 'Spends money', publish: 'Publishes', send: 'Sends', delete: 'Deletes' };

/** A gate as a quiet badge: no hue, because nothing waits yet. Its label and price are in the tooltip. */
export function GateBadge({ gate }: { gate: Pick<GateSpec, 'kind' | 'label' | 'cost'> }) {
  const detail = [gate.label, gate.cost ? formatPrice(gate.cost) : null].filter(Boolean).join(' · ');
  const badge = (
    <Badge className="gap-1">
      <ShieldCheck className="size-3" strokeWidth={1.75} aria-hidden />
      {gateWords[gate.kind]}
    </Badge>
  );
  if (!detail) return badge;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{badge}</TooltipTrigger>
      <TooltipContent side="bottom" className="max-w-72 [overflow-wrap:anywhere]">
        {detail}
      </TooltipContent>
    </Tooltip>
  );
}
