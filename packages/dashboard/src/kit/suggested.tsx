import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useDraft } from '../react/hooks';

/**
 * Marks a part that a suggested update adds or changes (M6b). The suggestion's drafting agent wraps each new or changed
 * block in it, on lines of its own; Accept strips the wrappers. While the frame runs a suggestion's draft, the part
 * gets the mark: a dashed outline just outside it and a small "Suggested" label on its top edge, in greys only (the
 * bar under the frame carries the waiting state and asks you to decide). Otherwise it renders its children as they are, so a dashboard with a
 * leftover wrapper looks exactly like one without.
 */
export function Suggested({ note, children }: { note?: string; children: ReactNode }) {
  const draft = useDraft();
  const ref = useRef<HTMLDivElement>(null);
  // A part at the very top of the frame (a whole page, wrapped) has no room above it: its label sits just inside the
  // outline instead, or the frame would clip it.
  const [atTop, setAtTop] = useState(false);
  useLayoutEffect(() => {
    if (draft && ref.current) setAtTop(ref.current.getBoundingClientRect().top < 24);
  }, [draft]);
  if (!draft) return <>{children}</>;
  const label = note ? `Suggested: ${note}` : 'Suggested';
  return (
    <div ref={ref} role="group" aria-label={label} className="relative min-w-0">
      {/* The outline is drawn 8px outside the part's box (kit.css), so the mark adds no space, moves nothing and never
          makes the page scroll sideways. */}
      <div aria-hidden className="suggested-mark pointer-events-none absolute inset-0 z-10 rounded-md">
        <span
          title={note}
          // The label takes the pointer (the mark doesn't), so a cut note shows whole on hover.
          className={`pointer-events-auto absolute left-3 flex max-w-[calc(100%-24px)] items-center gap-1.5 rounded-xs bg-bg px-1.5 text-caption whitespace-nowrap text-fg-secondary ${atTop ? 'top-1' : '-top-2 -translate-y-1/2'}`}
        >
          <span className="shrink-0">Suggested</span>
          {note && <span className="max-w-80 min-w-0 truncate text-fg-tertiary">· {note}</span>}
        </span>
      </div>
      {children}
    </div>
  );
}
