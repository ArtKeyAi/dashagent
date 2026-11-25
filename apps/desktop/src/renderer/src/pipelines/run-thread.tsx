import type { RunMessage } from '@dashagent/types';
import { ArrowRight } from 'lucide-react';
import { useState } from 'react';
import { cn, formatAgo, formatCount } from '@dashagent/ui';

/** A message longer than this (or with more lines) folds to four lines, with "Show more". */
const LONG_TEXT = 280;
const LONG_LINES = 4;

/**
 * The messages of a task or free workflow, through the orchestrator: who wrote to whom, when, and what. Oldest first,
 * folded to the latest `fold` until "Show all". The run keeps its latest 200; when there were more, the thread says so
 * rather than pretend it's complete. A message that arrives while the thread is open fades in; the ones already there
 * when it opened don't.
 */
export function MessageThread({
  messages,
  count,
  fold,
  now,
  compact = false,
}: {
  messages: RunMessage[];
  /** How many messages the run has in all (more than `messages` once it passed 200). */
  count: number;
  fold: number;
  now: number;
  compact?: boolean;
}) {
  // How many older messages "Show all" revealed, or null while folded.
  const [revealed, setRevealed] = useState<number | null>(null);
  // Messages already there when the thread opened appear as they are; later ones (and revealed ones) fade in.
  const [initial] = useState(messages.length);
  // One message more than `fold` shows whole, so "Show all 7" never hides a single message.
  const folded = revealed === null && messages.length > fold + 1;
  const shown = folded ? messages.slice(-fold) : messages;
  const missing = Math.max(0, count - messages.length);

  return (
    <div className="min-w-0">
      {folded ? (
        <button
          type="button"
          onClick={() => setRevealed(messages.length - fold)}
          className="mb-3 text-caption text-fg underline underline-offset-2 tabular-nums"
        >
          {missing > 0 ? `Show the latest ${formatCount(messages.length)}` : `Show all ${formatCount(messages.length)}`}
        </button>
      ) : (
        missing > 0 && (
          <p className="mb-3 text-caption text-fg-tertiary tabular-nums [overflow-wrap:anywhere]">
            The latest {formatCount(messages.length)} of {formatCount(count)} messages. The rest are in messages.jsonl in the run’s folder.
          </p>
        )
      )}
      <ol aria-label="Messages" className={cn('flex min-w-0 flex-col', compact ? 'gap-2' : 'gap-3')}>
        {shown.map((message, index) => {
          const position = messages.length - shown.length + index;
          return (
            <Message
              key={`${position}-${message.at}`}
              message={message}
              now={now}
              compact={compact}
              entering={position >= initial || (revealed !== null && position < revealed)}
            />
          );
        })}
      </ol>
    </div>
  );
}

function Message({ message, now, compact, entering }: { message: RunMessage; now: number; compact: boolean; entering: boolean }) {
  const long = message.text.length > LONG_TEXT || message.text.split('\n').length > LONG_LINES;
  const [open, setOpen] = useState(false);
  return (
    <li className={cn('min-w-0', entering && 'appear')}>
      <p className="flex min-w-0 items-center gap-1 text-caption text-fg-tertiary">
        {/* Each name caps at 38%, so a short name is never squeezed to "orch…" by a long one beside it. */}
        <span className="max-w-[38%] shrink-0 truncate font-medium text-fg-secondary" title={message.from}>
          {message.from}
        </span>
        <ArrowRight className="size-3 shrink-0" strokeWidth={1.75} aria-label="to" />
        <span className="max-w-[38%] shrink-0 truncate font-medium text-fg-secondary" title={message.to}>
          {message.to}
        </span>
        <span aria-hidden className="shrink-0">
          ·
        </span>
        <span className="min-w-0 truncate whitespace-nowrap">{formatAgo(Math.min(message.at, now), now)}</span>
      </p>
      <p
        className={cn(
          'mt-0.5 min-w-0 whitespace-pre-line text-fg select-text [overflow-wrap:anywhere]',
          compact ? 'text-caption' : 'text-body',
          long && !open && (compact ? 'line-clamp-2' : 'line-clamp-4'),
        )}
      >
        {message.text}
      </p>
      {long && (
        <button type="button" onClick={() => setOpen((value) => !value)} className="mt-0.5 text-caption text-fg-secondary underline underline-offset-2">
          {open ? 'Show less' : 'Show more'}
        </button>
      )}
    </li>
  );
}
