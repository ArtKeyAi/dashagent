import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from '@halfdesk/ui';

/** The side panel's width (`dashboard-page.tsx`: 400px, at most the width less 96px). */
const panelWidth = (width: number) => Math.min(400, width - 96);
/** The bar's widest, and its margin from the frame's edges and the panel. */
const MAX_WIDTH = 640;
const MARGIN = 16;

/**
 * A decision floating at the bottom of the dashboard's frame (DESIGN.md, "The suggestion bar"): the suggestion bar and
 * the change preview's bar.
 * - It never blocks the page: it floats over the frame and the frame keeps its size.
 * - While the side panel is open it stays centred in the width the panel leaves.
 * - It rises 8px with opacity (200ms) and leaves faster (150ms), still showing what it showed last. Under reduced
 *   motion, opacity only.
 * - `data-suggestion-bar` lets other floating layers (the schedule proposal popup) stand above it while it's open.
 */
export function FloatingBar({
  open,
  empty,
  label,
  panelOpen,
  panelInstant,
  onHeight,
  children,
}: {
  open: boolean;
  /** Nothing has shown yet: there's nothing to leave with. */
  empty: boolean;
  label: string;
  panelOpen: boolean;
  /** The panel opened or closed from the keyboard: the bar moves aside at once too. */
  panelInstant: boolean;
  /** The bar's height while it shows, 0 when it's gone, so the notices can stand above it. */
  onHeight: (height: number) => void;
  children: ReactNode;
}) {
  const wrapper = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = wrapper.current;
    if (!element) return;
    setWidth(element.clientWidth);
    const observer = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const onHeightRef = useRef(onHeight);
  onHeightRef.current = onHeight;
  useLayoutEffect(() => {
    const element = bar.current;
    if (!element || !open) {
      onHeightRef.current(0);
      return;
    }
    const observer = new ResizeObserver(() => onHeightRef.current(element.offsetHeight));
    observer.observe(element);
    return () => {
      observer.disconnect();
      onHeightRef.current(0);
    };
  }, [open]);

  // Centred in what the side panel leaves uncovered. Only the shift animates; the width follows at once.
  const covered = panelOpen && width > 0 ? panelWidth(width) : 0;
  const barWidth = Math.max(0, Math.min(MAX_WIDTH, width - covered - 2 * MARGIN));

  return (
    <div
      ref={wrapper}
      className={cn(
        'pointer-events-none absolute inset-x-0 bottom-4 z-10 flex justify-center',
        'transition-transform duration-240 ease-out motion-reduce:transition-none',
        !panelOpen && 'duration-180',
        panelInstant && 'transition-none',
      )}
      style={{ transform: covered ? `translateX(${-covered / 2}px)` : undefined }}
    >
      <section
        ref={bar}
        aria-label={label}
        data-suggestion-bar=""
        data-state={open ? 'open' : 'closed'}
        inert={!open || undefined}
        style={{ width: barWidth || undefined }}
        className={cn(
          'pointer-events-auto max-w-full rounded-md border border-border bg-bg text-fg shadow-layer select-text',
          'transition-[opacity,transform] duration-200 ease-out motion-reduce:transition-opacity motion-reduce:duration-120',
          'starting:translate-y-2 starting:opacity-0 motion-reduce:starting:translate-y-0',
          !open && 'pointer-events-none translate-y-2 opacity-0 duration-150 motion-reduce:translate-y-0 motion-reduce:duration-100',
          empty && 'hidden',
        )}
      >
        {children}
      </section>
    </div>
  );
}
