import type { AttentionItem, AttentionKind } from '@dashagent/types';
import { CalendarClock, FileDiff, MessageCircleQuestion, ShieldAlert, Stamp, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { cn, formatAgo, formatCount, Popover, PopoverContent, PopoverTrigger, StatusDot, useInstant } from '@dashagent/ui';
import { openPipeline } from '@/lib/navigate';
import { showProposal } from './proposals';
import { useAttention } from './use-attention';

/** Each kind's icon, and a label when the title doesn't already say what it is. */
const kinds: Record<AttentionKind, { label: string | null; icon: LucideIcon | null }> = {
  gate: { label: 'Approval', icon: Stamp },
  request: { label: 'A step asks', icon: MessageCircleQuestion },
  safety: { label: null, icon: ShieldAlert },
  proposal: { label: 'Schedule proposal', icon: CalendarClock },
  // A fire that couldn't start failed: the red dot, not an icon.
  fireFailed: { label: null, icon: null },
  review: { label: 'Chat edit to review', icon: FileDiff },
};

/**
 * The top bar's waiting count: everything across the pipelines that waits for the user (gates, step cards, safety
 * changes, schedule proposals, fires that couldn't start, chat edits to review), with the amber dot. Hidden at zero.
 * Its list opens a pipeline, or brings a proposal's popup back.
 */
export function AttentionButton() {
  const items = useAttention();
  const [open, setOpen] = useState(false);
  const instant = useInstant();
  const count = items?.length ?? 0;
  if (count === 0) return null;
  const now = Date.now();

  const go = (item: AttentionItem) => {
    setOpen(false);
    if (item.kind === 'proposal' && item.scheduleId) showProposal(item.scheduleId);
    else openPipeline(item.pipelineId);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`${formatCount(count)} waiting for you`}
          className="pressable no-drag flex h-7 items-center gap-2 rounded-sm px-2 text-body text-fg-secondary tabular-nums transition-opacity duration-180 ease-out hover:bg-bg-muted hover:text-fg aria-expanded:bg-bg-emphasis aria-expanded:text-fg starting:opacity-0"
          {...instant.trigger}
        >
          <StatusDot tone="waiting" />
          {formatCount(count)} waiting
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" instant={instant.instant} {...instant.content} className="flex max-h-[min(480px,calc(100vh-72px))] w-96 flex-col p-1">
        <p className="px-2 pt-1.5 pb-1 text-caption text-fg-tertiary">Waiting for you, oldest first</p>
        <ul aria-label="Waiting for you" className="min-h-0 overflow-y-auto">
          {items!.map((item) => {
            const { label, icon: Icon } = kinds[item.kind];
            return (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => go(item)}
                  className="flex w-full min-w-0 items-start gap-2.5 rounded-sm px-2 py-1.5 text-left transition-colors duration-120 ease-out hover:bg-bg-muted focus-visible:bg-bg-muted"
                >
                  <span className="flex h-5 w-4 shrink-0 items-center justify-center">
                    {Icon ? <Icon className="size-4 text-fg-tertiary" strokeWidth={1.75} aria-hidden /> : <StatusDot tone="failed" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 text-body text-fg [overflow-wrap:anywhere]" title={item.title.length > 70 ? item.title : undefined}>
                      {item.title}
                    </span>
                    <span className={cn('block truncate text-caption text-fg-tertiary')} title={item.pipelineName}>
                      {label && `${label} · `}
                      {item.pipelineName}
                      {item.scheduled && item.kind !== 'proposal' && item.kind !== 'fireFailed' ? ' · on a schedule' : ''}
                    </span>
                  </span>
                  <span className="shrink-0 pt-0.5 text-caption whitespace-nowrap text-fg-tertiary tabular-nums">{formatAgo(item.since, now).replace(/^on /, '')}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
