import type { RunId, RunMessage } from '@dashagent/types';
import { Button, cn, formatAgo, Skeleton } from '@dashagent/ui';
import { useState } from 'react';
import { useRun } from '../../react/hooks';
import { ChevronRightIcon } from '../icons';

/** A message longer than this (characters or lines) folds, with Show more. */
const FOLD_CHARS = 480;
const FOLD_LINES = 6;

const nameOf = (who: string) => (who === 'orchestrator' ? 'Orchestrator' : who === 'user' ? 'You' : who);

function Message({ message }: { message: RunMessage }) {
  const long = message.text.length > FOLD_CHARS || message.text.split('\n').length > FOLD_LINES;
  const [open, setOpen] = useState(false);
  return (
    <li className="appear min-w-0 py-3">
      <div className="flex min-w-0 items-baseline gap-2">
        <p className="flex min-w-0 flex-1 items-center gap-1 text-body font-medium text-fg">
          <span className="truncate" title={message.from}>
            {nameOf(message.from)}
          </span>
          <ChevronRightIcon aria-label="to" className="size-3.5 shrink-0 text-fg-tertiary" />
          <span className="truncate" title={message.to}>
            {nameOf(message.to)}
          </span>
        </p>
        <time dateTime={new Date(message.at).toISOString()} title={new Date(message.at).toLocaleString()} className="shrink-0 text-caption text-fg-tertiary tabular-nums">
          {formatAgo(message.at)}
        </time>
      </div>
      <p className={cn('mt-1 max-w-[72ch] text-body whitespace-pre-wrap text-fg-secondary select-text [overflow-wrap:anywhere]', long && !open && 'line-clamp-6')}>{message.text}</p>
      {long && (
        <Button variant="ghost" size="sm" className="-ml-2 mt-1" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Show less' : 'Show more'}
        </Button>
      )}
    </li>
  );
}

/**
 * A task's or free workflow's messages, oldest first: who sent each one to whom (the orchestrator, a subagent, you),
 * when, and the text, folded when long. Live while the run goes. The run keeps its latest 200 messages here.
 */
export function MessageThread({ runId, empty = 'No messages yet. They show here as the orchestrator hands work to the subagents.' }: { runId: RunId; empty?: string }) {
  const { data: run, error } = useRun(runId);
  if (error) return <p className="text-body text-fg-secondary">{error}</p>;
  if (!run) {
    return (
      <div aria-hidden className="flex flex-col gap-3 py-3">
        <Skeleton className="h-4 w-48" />
        <Skeleton className="h-4 w-4/5" />
      </div>
    );
  }
  const messages = run.messages ?? [];
  if (messages.length === 0) return <p className="py-3 text-body text-fg-secondary">{empty}</p>;
  const count = run.messageCount ?? messages.length;
  // Keys that survive the window sliding (the oldest drop off as new ones arrive), so only new messages animate in.
  const seen = new Map<string, number>();
  const keys = messages.map((message) => {
    const base = `${message.at}:${message.from}:${message.to}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return `${base}:${n}`;
  });
  return (
    <div className="min-w-0">
      {count > messages.length && (
        <p className="pb-1 text-caption text-fg-tertiary tabular-nums">
          The latest {messages.length.toLocaleString()} of {count.toLocaleString()} messages
        </p>
      )}
      <ol role="log" aria-label="Messages" className="divide-y divide-border">
        {messages.map((message, index) => (
          <Message key={keys[index]} message={message} />
        ))}
      </ol>
    </div>
  );
}
