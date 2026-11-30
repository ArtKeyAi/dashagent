import type { MarketScreenshot } from '@dashagent/types';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useRef, useState, type CSSProperties } from 'react';
import { Button, cn, Dialog, DialogContent, DialogTitle, formatCount, Kbd } from '@dashagent/ui';
import { useMedia } from './store';

/**
 * A suite's screenshots: a row of 16:10 thumbnails that scrolls sideways, then a lightbox. The lightbox grows out of the
 * thumbnail it was opened from (its transform origin sits there), steps with ← and →, and closes with Escape. Opened
 * from the keyboard it appears at once; under reduced motion it only fades (the dialog's own rules).
 */
export function Gallery({ name, screenshots }: { name: string; screenshots: MarketScreenshot[] }) {
  const [open, setOpen] = useState<{ index: number; origin: string; instant: boolean } | null>(null);
  const [shown, setShown] = useState(0);
  const thumbs = useRef<Array<HTMLButtonElement | null>>([]);

  const show = (index: number, fromKeyboard: boolean) => {
    const rect = thumbs.current[index]?.getBoundingClientRect();
    const origin = rect
      ? `calc(50% + ${Math.round(rect.left + rect.width / 2 - window.innerWidth / 2)}px) calc(50% + ${Math.round(rect.top + rect.height / 2 - window.innerHeight / 2)}px)`
      : '50% 50%';
    setShown(index);
    setOpen({ index, origin, instant: fromKeyboard });
  };
  const step = (by: number) => setShown((current) => (current + by + screenshots.length) % screenshots.length);

  return (
    <section aria-label="Screenshots">
      <ul className="-mx-6 flex snap-x snap-mandatory scroll-px-6 gap-3 overflow-x-auto px-6 pb-2">
        {screenshots.map((shot, index) => (
          <li key={shot.id} className="w-[288px] flex-none snap-start">
            <button
              ref={(el) => {
                thumbs.current[index] = el;
              }}
              type="button"
              aria-label={`Screenshot ${index + 1} of ${screenshots.length}${shot.caption ? `: ${shot.caption}` : ''}`}
              onClick={(event) => show(index, event.detail === 0)}
              className="group block w-full overflow-hidden rounded-md border border-border bg-bg-subtle transition-colors duration-120 ease-out hover:border-border-strong"
            >
              <Shot id={shot.id} className="aspect-[16/10] transition-transform duration-240 ease-out group-hover:scale-[1.02] motion-reduce:group-hover:scale-100" />
            </button>
            <p dir="auto" className="mt-1.5 line-clamp-2 min-h-4 text-caption text-fg-tertiary" title={shot.caption}>
              {shot.caption}
            </p>
          </li>
        ))}
      </ul>

      <Dialog open={open !== null} onOpenChange={(next) => !next && setOpen(null)}>
        <DialogContent
          instant={open?.instant}
          aria-describedby={undefined}
          style={{ transformOrigin: open?.origin } as CSSProperties}
          className="w-[min(1200px,calc(100vw-96px))] max-w-none overflow-hidden"
          onKeyDown={(event) => {
            if (event.key === 'ArrowRight') step(1);
            else if (event.key === 'ArrowLeft') step(-1);
            else return;
            event.preventDefault();
          }}
        >
          <div className="flex h-11 items-center gap-3 border-b border-border pr-2 pl-4">
            <DialogTitle className="min-w-0 flex-1 truncate text-body font-medium" dir="auto">
              {name}
            </DialogTitle>
            {screenshots.length > 1 && (
              <span className="text-caption text-fg-tertiary tabular-nums">
                {formatCount(shown + 1)} of {formatCount(screenshots.length)}
              </span>
            )}
            <Button size="sm" variant="ghost" aria-label="Close" className="w-7 px-0" onClick={() => setOpen(null)}>
              <X strokeWidth={1.75} aria-hidden />
            </Button>
          </div>
          <div className="relative bg-bg-subtle">
            <Shot key={screenshots[shown]?.id} id={screenshots[shown]?.id ?? null} fit className="aspect-[16/10] max-h-[calc(100vh-200px)] w-full transition-opacity duration-150 ease-out starting:opacity-0" />
            {screenshots.length > 1 && (
              <>
                <StepButton side="left" onClick={() => step(-1)} />
                <StepButton side="right" onClick={() => step(1)} />
              </>
            )}
          </div>
          <div className="flex min-h-11 items-center gap-3 border-t border-border px-4 py-2.5">
            <p dir="auto" className="min-w-0 flex-1 text-body text-fg-secondary [overflow-wrap:anywhere]">
              {screenshots[shown]?.caption || ' '}
            </p>
            {screenshots.length > 1 && (
              <span className="flex shrink-0 items-center gap-1 text-caption text-fg-tertiary">
                <Kbd>←</Kbd>
                <Kbd>→</Kbd>
              </span>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function StepButton({ side, onClick }: { side: 'left' | 'right'; onClick: () => void }) {
  const Icon = side === 'left' ? ChevronLeft : ChevronRight;
  return (
    <Button
      size="sm"
      aria-label={side === 'left' ? 'Previous screenshot' : 'Next screenshot'}
      onClick={onClick}
      className={cn('absolute top-1/2 w-7 -translate-y-1/2 px-0 shadow-layer', side === 'left' ? 'left-3' : 'right-3')}
    >
      <Icon strokeWidth={1.75} aria-hidden />
    </Button>
  );
}

/** One screenshot from the marketplace; its box holds the space while it loads. */
function Shot({ id, className, fit = false }: { id: string | null; className?: string; fit?: boolean }) {
  const url = useMedia(id);
  return (
    <span className={cn('relative block w-full overflow-hidden bg-bg-subtle', className)}>
      {url && (
        <img
          src={url}
          alt=""
          draggable={false}
          className={cn('absolute inset-0 size-full transition-opacity duration-180 ease-out starting:opacity-0', fit ? 'object-contain' : 'object-cover object-top')}
        />
      )}
    </span>
  );
}
