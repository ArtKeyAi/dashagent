import { cn, formatCount } from '@dashagent/ui';
import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { diffStats, diffWords, foldEqual, type DiffPart } from './text-diff';

// Insertions and deletions are grey tints, never hues (DESIGN.md: a diff's lines aren't states). An insertion is the
// darker tint with an underline; a deletion the lighter one, struck through, in secondary text.
const insertClass =
  'rounded-xs bg-bg-emphasis text-fg underline decoration-fg-secondary underline-offset-[3px] [box-decoration-break:clone]';
const deleteClass = 'rounded-xs bg-bg-muted text-fg-secondary line-through decoration-fg-tertiary [box-decoration-break:clone]';

const place = (index: number, count: number) => (index === 0 ? 'first' : index === count - 1 ? 'last' : 'middle');

/** A change's text with its outer spaces and line breaks left untinted, so a tint or underline starts at the word. */
function Mark({ as: Tag, className, label, text }: { as: 'ins' | 'del'; className: string; label: string; text: string }) {
  const [, lead = '', core = '', trail = ''] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text) ?? [];
  return (
    <>
      {lead}
      {core && (
        <Tag className={className}>
          <span className="sr-only">{label}</span>
          {core}
        </Tag>
      )}
      {trail}
    </>
  );
}

/** One side's text (or both, inline), with long unchanged stretches folded until opened. */
function DiffText({ parts, show, open, onOpen }: { parts: DiffPart[]; show: 'both' | 'before' | 'after'; open: ReadonlySet<number>; onOpen: (index: number) => void }) {
  const changed = parts.some((part) => part.op !== 'equal');
  return (
    <div className="min-w-0 text-body whitespace-pre-wrap text-fg select-text [overflow-wrap:anywhere]">
      {parts.map((part, index) => {
        if (part.op === 'insert') {
          if (show === 'before') return null;
          return <Mark key={index} as="ins" className={insertClass} label="Added: " text={part.text} />;
        }
        if (part.op === 'delete') {
          if (show === 'after') return null;
          // Inline, a removal sits 4px before the addition that replaces it, so "30" and "14" don't read as "3014".
          const replaced = show === 'both' && parts[index + 1]?.op === 'insert' && !/\s$/.test(part.text);
          return <Mark key={index} as="del" className={cn(deleteClass, replaced && 'mr-1')} label="Removed: " text={part.text} />;
        }
        const fold = changed && !open.has(index) ? foldEqual(part.text, place(index, parts.length)) : null;
        if (!fold) return <Fragment key={index}>{part.text}</Fragment>;
        return (
          <Fragment key={index}>
            {fold.head}
            <span className="my-1.5 flex">
              <button
                type="button"
                onClick={() => onOpen(index)}
                className="rounded-xs bg-bg-subtle px-2 text-caption text-fg-secondary tabular-nums transition-colors duration-120 ease-out hover:bg-bg-muted hover:text-fg"
              >
                Show {formatCount(fold.count)} unchanged {fold.count === 1 ? 'word' : 'words'}
              </button>
            </span>
            {fold.tail}
          </Fragment>
        );
      })}
    </div>
  );
}

function summary(added: number, removed: number): string {
  if (added === 0 && removed === 0) return 'No changes';
  const words = (count: number) => `${formatCount(count)} ${count === 1 ? 'word' : 'words'}`;
  if (removed === 0) return `${words(added)} added`;
  if (added === 0) return `${words(removed)} removed`;
  return `${words(added)} added, ${formatCount(removed)} removed`;
}

/**
 * Before and after text, word by word: for redlines, edited copy and anything a run rewrote. `inline` (the default)
 * shows one text with removals struck through and additions underlined; `split` shows Before and After side by side
 * (stacked on narrow frames). Long unchanged stretches fold around the changes. A diff is grey, never red and green.
 * It draws its own border, so don't put it in a `card` section.
 */
export function TextDiff({ before, after, mode = 'inline', label }: { before: string; after: string; mode?: 'inline' | 'split'; label?: ReactNode }) {
  const parts = useMemo(() => diffWords(before, after), [before, after]);
  const { added, removed } = useMemo(() => diffStats(parts), [parts]);
  const [open, setOpen] = useState<ReadonlySet<number>>(() => new Set());
  // A new text pair starts folded again.
  const [pair, setPair] = useState(parts);
  if (pair !== parts) {
    setPair(parts);
    setOpen(new Set());
  }
  const onOpen = (index: number) => setOpen((current) => new Set(current).add(index));
  const empty = !before && !after;

  const panel = (side: 'both' | 'before' | 'after', heading?: string) => (
    <section className="min-w-0 rounded-md border border-border bg-bg">
      {heading && <h4 className="border-b border-border px-4 py-2 text-label text-fg-secondary">{heading}</h4>}
      <div className="px-4 py-3">
        {(side === 'before' ? before : side === 'after' ? after : before || after) ? (
          <DiffText parts={parts} show={side} open={open} onOpen={onOpen} />
        ) : (
          <p className="text-body text-fg-tertiary">Empty</p>
        )}
      </div>
    </section>
  );

  return (
    <div className={cn('min-w-0', mode === 'inline' && 'max-w-[640px]')}>
      <div className="mb-2 flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        {label && <p className="min-w-0 text-label text-fg [overflow-wrap:anywhere]">{label}</p>}
        <p className="text-caption text-fg-tertiary tabular-nums">{empty ? 'Both versions are empty' : summary(added, removed)}</p>
      </div>
      {empty ? null : mode === 'split' ? (
        <div className="grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2">
          {panel('before', 'Before')}
          {panel('after', 'After')}
        </div>
      ) : (
        panel('both')
      )}
    </div>
  );
}
