import { Button, cn, Dialog, DialogContent, DialogDescription, DialogTitle, Kbd, Tooltip, TooltipContent, TooltipTrigger } from '@halfdesk/ui';
import { useRef, useState, type ReactNode } from 'react';
import { XIcon } from './icons';
import { useViewState } from './kept';

/** The runtime marks how the user last acted (`data-modality` on `<html>`); keyboard actions don't animate. */
const fromKeyboard = () => typeof document !== 'undefined' && document.documentElement.dataset['modality'] === 'keyboard';

/**
 * A details panel that slides over the page from the right, for a row, a document or anything that needs more room
 * than a table cell. It's a dialog: focus stays in it, and Escape, its X or a click beside it closes it, handing
 * focus back to what opened it. `md` is 480px wide, `lg` 720px (documents, diffs). Opened or closed from the
 * keyboard it appears and leaves at once.
 */
export function Sheet({
  open,
  onOpenChange,
  title,
  description,
  actions,
  size = 'md',
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  /** A line under the title: what this is, when it changed. */
  description?: ReactNode;
  /** Buttons for what's shown (one primary at most), under the title. */
  actions?: ReactNode;
  size?: 'md' | 'lg';
  children: ReactNode;
}) {
  // Read at each open and close (and when it mounts open): the key or click that did it has set the modality.
  const [was, setWas] = useState(open);
  const [instant, setInstant] = useState(fromKeyboard);
  if (was !== open) {
    setWas(open);
    setInstant(fromKeyboard());
  }
  // A sheet with a text title that was open before the frame reloaded opens again (`view.ts`). A record's sheet,
  // whose title comes with the record it shows, can't: its own state picks the record.
  useViewState(typeof title === 'string' && title ? `sheet|${title}` : null, open ? 'open' : 'closed', () => onOpenChange(true), (saved) => saved === 'open');
  // What had focus before it opened (a row, a button) gets it back. Radix would hand it to a Dialog trigger, and a
  // sheet opened from a table row has none.
  const opener = useRef<HTMLElement | null>(null);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        instant={instant}
        className={cn('sheet', size === 'lg' && 'sheet-lg')}
        // Focus the panel itself, not its first button: the X's tooltip would pop up on every open.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          const panel = event.currentTarget as HTMLElement | null;
          const active = panel?.ownerDocument.activeElement;
          opener.current = active instanceof HTMLElement && !panel?.contains(active) ? active : null;
          panel?.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (opener.current?.isConnected) opener.current.focus({ preventScroll: true });
        }}
        // Escape in a search field with text clears the search first (SearchInput), and the next one closes.
        onEscapeKeyDown={(event) => {
          const target = event.target;
          if (target instanceof HTMLInputElement && target.type === 'search' && target.value) event.preventDefault();
        }}
        // No description: tell Radix it's left out on purpose.
        {...(description ? {} : { 'aria-describedby': undefined })}
      >
        <header className="shrink-0 border-b border-border px-5 pt-4 pb-3">
          <div className="flex min-w-0 items-start gap-3">
            <div className="min-w-0 flex-1">
              <DialogTitle className="line-clamp-3 text-title-sm [overflow-wrap:anywhere]">{title}</DialogTitle>
              {description && <DialogDescription className="mt-0.5 text-caption text-fg-secondary [overflow-wrap:anywhere]">{description}</DialogDescription>}
            </div>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="ghost" size="sm" className="-mt-0.5 -mr-2 w-7 px-0" aria-label="Close" onClick={() => onOpenChange(false)}>
                  <XIcon aria-hidden />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom" align="end" className="flex items-center gap-2">
                Close <Kbd variant="inverse">Esc</Kbd>
              </TooltipContent>
            </Tooltip>
          </div>
          {actions && <div className="mt-3 flex min-w-0 flex-wrap items-center gap-2">{actions}</div>}
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
      </DialogContent>
    </Dialog>
  );
}
