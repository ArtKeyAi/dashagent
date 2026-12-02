import type { Suggestion } from '@halfdesk/types';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button, cn, formatCount, LoadingButton, Spinner, StatusDot, Tooltip, TooltipContent, TooltipTrigger } from '@halfdesk/ui';
import { FloatingBar } from './floating-bar';
import type { SuggestionFlow } from './suggestion-state';

/** Stepping between suggestions cross-fades the text (DESIGN.md: 150ms). */
const STEP_FADE = 150;

/**
 * A suggested update waiting on this dashboard (M6b decision 6), as a floating layer at the bottom of the frame: the
 * waiting dot, "Suggested: title", the why on one line (the rest on hover or focus), "1 of N" with previous and next
 * when several wait, and Discard, Adjust in chat and Accept. The host draws it, so dashboard code can never accept.
 * It floats like the change preview's bar (`FloatingBar`); stepping cross-fades only its text. It steps aside while a
 * waiting change is previewed (`hidden`).
 */
export function SuggestionBar({
  flow,
  hidden = false,
  panelOpen,
  panelInstant,
  onAdjust,
  onHeight,
}: {
  flow: SuggestionFlow;
  hidden?: boolean;
  panelOpen: boolean;
  /** The panel opened or closed from the keyboard: the bar moves aside at once too. */
  panelInstant: boolean;
  onAdjust: (suggestion: Suggestion, fromKeyboard: boolean) => void;
  /** The bar's height while it shows, 0 when it's gone, so the notices can stand above it. */
  onHeight: (height: number) => void;
}) {
  const { pending, current, index } = flow;
  const open = current !== null && !hidden;
  // The bar stays while it leaves, showing what it showed last.
  const [shown, setShown] = useState<Suggestion | null>(current);
  useEffect(() => {
    if (current) setShown(current);
  }, [current]);
  // A step from the keyboard swaps the text at once (DESIGN.md: keyboard actions don't animate); only that step.
  const [steppedFromKeyboard, setSteppedFromKeyboard] = useState(false);
  useEffect(() => setSteppedFromKeyboard(false), [current?.id]);

  const s = shown;
  const busy = s && flow.busy?.id === s.id ? flow.busy.action : null;
  const step = (delta: 1 | -1, fromKeyboard: boolean) => {
    setSteppedFromKeyboard(fromKeyboard);
    flow.step(delta);
  };

  return (
    <FloatingBar open={open} empty={!s} label="Suggested update" panelOpen={panelOpen} panelInstant={panelInstant} onHeight={onHeight}>
      {s && (
        <>
          <div className="flex min-w-0 items-center gap-3 pt-3 pr-3 pl-4">
            <StatusDot tone="waiting" />
            <CrossFade id={s.id} instant={steppedFromKeyboard} className="min-w-0 flex-1">
              <FoldedText className="text-body" full={`Suggested: ${s.title}`}>
                <span className="text-fg-secondary">Suggested:</span> <span className="font-medium text-fg">{s.title}</span>
              </FoldedText>
            </CrossFade>
            {pending.length > 1 && (
              <div className="-my-1 flex shrink-0 items-center gap-1">
                <span className="pr-1 text-caption text-fg-tertiary tabular-nums" aria-live="polite">
                  {formatCount(index + 1)} of {formatCount(pending.length)}
                </span>
                <StepButton label="Previous suggestion" disabled={index <= 0} onClick={(kb) => step(-1, kb)}>
                  <ChevronLeft strokeWidth={1.75} aria-hidden />
                </StepButton>
                <StepButton label="Next suggestion" disabled={index >= pending.length - 1} onClick={(kb) => step(1, kb)}>
                  <ChevronRight strokeWidth={1.75} aria-hidden />
                </StepButton>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-2 pt-1 pr-3 pb-3 pl-9">
            <CrossFade id={`${s.id}-${s.revising}-${flow.error ?? ''}`} instant={steppedFromKeyboard} className="min-w-[180px] flex-1 basis-[180px]">
              {s.revising ? (
                <p className="flex min-w-0 items-center gap-2 text-caption text-fg-secondary" role="status">
                  <Spinner />
                  <span className="min-w-0 truncate">Redrafting as you asked: revision {formatCount(s.revision + 1)} shows when it’s ready</span>
                </p>
              ) : flow.error ? (
                <FoldedText className="text-caption text-fg-secondary" role="alert" full={flow.error}>
                  <StatusDot tone="failed" className="mr-2 inline-block align-[1px]" />
                  {flow.error}
                </FoldedText>
              ) : (
                <FoldedText className="text-caption text-fg-secondary" full={s.why}>
                  {s.why}
                </FoldedText>
              )}
            </CrossFade>
            <div className="flex shrink-0 items-center gap-2">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="ghost" disabled={busy === 'accept'} onClick={() => current && void flow.discard(current)}>
                    Discard
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="top" className="max-w-64">
                  Back to your dashboard as it is. This won’t be suggested again.
                </TooltipContent>
              </Tooltip>
              <Button disabled={busy !== null} onClick={(event) => current && onAdjust(current, event.detail === 0)}>
                Adjust in chat
              </Button>
              <Tooltip>
                <TooltipTrigger asChild>
                  <LoadingButton variant="primary" loading={busy === 'accept'} disabled={s.revising} onClick={() => current && void flow.accept(current)}>
                    Accept
                  </LoadingButton>
                </TooltipTrigger>
                <TooltipContent side="top" align="end" className="max-w-64">
                  Keeps it as one change. Undo is in History.
                </TooltipContent>
              </Tooltip>
            </div>
          </div>
        </>
      )}
    </FloatingBar>
  );
}

function StepButton({ label, disabled, onClick, children }: { label: string; disabled: boolean; onClick: (fromKeyboard: boolean) => void; children: ReactNode }) {
  return (
    <Button variant="ghost" size="sm" aria-label={label} disabled={disabled} className="h-6 w-6 px-0" onClick={(event) => onClick(event.detail === 0)}>
      {children}
    </Button>
  );
}

/**
 * One line, cut with an ellipsis. When it's cut, hovering or focusing it shows all of it (`full`, as plain text: the
 * tooltip is inverse, so the line's own colours wouldn't read there); a line that fits shows no tooltip. Focusable
 * only while there's more to read, so Tab doesn't stop on text that's already whole.
 */
export function FoldedText({ children, full, className, role }: { children: ReactNode; full: string; className?: string; role?: 'alert' }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [cut, setCut] = useState(false);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => setCut(element.scrollWidth > element.clientWidth + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [children]);
  return (
    <Tooltip open={cut && open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>
        <p ref={ref} role={role} tabIndex={cut ? 0 : undefined} className={cn('min-w-0 truncate rounded-xs', className)}>
          {children}
        </p>
      </TooltipTrigger>
      <TooltipContent side="top" align="start" className="max-w-[min(480px,calc(100vw-32px))] whitespace-normal [overflow-wrap:anywhere]">
        {full}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * Swaps its content with a cross-fade when `id` changes: the old content fades out in place while the new fades in,
 * stacked in one grid cell, so nothing moves. From the keyboard the swap is instant.
 */
function CrossFade({ id, instant, className, children }: { id: string; instant: boolean; className?: string; children: ReactNode }) {
  const last = useRef<{ id: string; node: ReactNode }>({ id, node: children });
  const [outgoing, setOutgoing] = useState<{ key: number; node: ReactNode } | null>(null);
  useLayoutEffect(() => {
    if (last.current.id !== id && !instant) setOutgoing({ key: Date.now(), node: last.current.node });
    last.current = { id, node: children };
  });
  useEffect(() => {
    if (!outgoing) return;
    const timer = window.setTimeout(() => setOutgoing(null), STEP_FADE + 30);
    return () => window.clearTimeout(timer);
  }, [outgoing]);

  return (
    <div className={cn('grid', className)}>
      {outgoing && (
        <div key={`out-${outgoing.key}`} aria-hidden inert className="pointer-events-none min-w-0 opacity-0 transition-opacity duration-150 ease-out [grid-area:1/1] starting:opacity-100 motion-reduce:duration-100">
          {outgoing.node}
        </div>
      )}
      <div key={id} className={cn('min-w-0 [grid-area:1/1]', !instant && 'transition-opacity duration-150 ease-out starting:opacity-0 motion-reduce:duration-100')}>
        {children}
      </div>
    </div>
  );
}
