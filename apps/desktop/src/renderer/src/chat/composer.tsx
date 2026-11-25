import { ComposerPrimitive } from '@assistant-ui/react';
import { ArrowUp, Square, SquarePen } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Kbd } from '@/components/ui/kbd';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { LoadingButton } from '@/components/ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useInstant } from '@/lib/use-instant';
import { cn } from '@/lib/utils';

type ComposerProps = {
  busy: boolean;
  stopping: boolean;
  /** Why the user can't send right now, shown in place of the hint. Null when they can. */
  reason: ReactNode | null;
  /** The chat has something in it, so "New chat" asks first. */
  hasContent: boolean;
  resetting: boolean;
  onReset: () => void;
  placeholder: string;
};

/**
 * The message box: Enter sends, Shift+Enter starts a new line. While the agent works, Send becomes Stop (Escape).
 * "New chat" sits at the left; the old conversation is kept on disk.
 */
export function Composer({ busy, stopping, reason, hasContent, resetting, onReset, placeholder }: ComposerProps) {
  const disabled = reason !== null;
  return (
    <ComposerPrimitive.Root
      data-chat-composer
      className={cn(
        // The message box is focused nearly all the time, so focus shows as a darker border rather than the ring.
        'rounded-md border border-border-strong bg-bg transition-colors duration-120 ease-out has-[textarea:focus]:border-focus',
        disabled && 'bg-bg-subtle',
      )}
    >
      <ComposerPrimitive.Input
        autoFocus
        rows={1}
        maxRows={12}
        maxLength={20000}
        submitMode="enter"
        addAttachmentOnPaste={false}
        placeholder={placeholder}
        aria-label="Message"
        className="block w-full resize-none bg-transparent px-3 pt-2.5 pb-1 text-body text-fg select-text placeholder:text-fg-tertiary focus-visible:outline-none disabled:text-fg-disabled"
      />
      <div className="flex min-h-10 items-center gap-2 px-1.5 pb-1.5">
        <NewChat hasContent={hasContent} busy={busy} resetting={resetting} onReset={onReset} />
        <div className="min-w-0 flex-1 text-caption text-fg-secondary [overflow-wrap:anywhere]">{reason}</div>
        {busy ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <ComposerPrimitive.Cancel asChild>
                <LoadingButton size="sm" loading={stopping}>
                  <Square className="size-3! fill-current" strokeWidth={1.75} aria-hidden />
                  Stop
                </LoadingButton>
              </ComposerPrimitive.Cancel>
            </TooltipTrigger>
            <TooltipContent className="flex items-center gap-2">
              Stop the agent <Kbd variant="inverse">Esc</Kbd>
            </TooltipContent>
          </Tooltip>
        ) : (
          <Tooltip>
            <TooltipTrigger asChild>
              <ComposerPrimitive.Send asChild>
                <Button variant="primary" size="sm">
                  <ArrowUp strokeWidth={1.75} aria-hidden />
                  Send
                </Button>
              </ComposerPrimitive.Send>
            </TooltipTrigger>
            <TooltipContent className="flex items-center gap-2">
              Send <Kbd variant="inverse">Enter</Kbd>
              <span className="text-inverse-fg/70">New line</span> <Kbd variant="inverse">Shift+Enter</Kbd>
            </TooltipContent>
          </Tooltip>
        )}
      </div>
    </ComposerPrimitive.Root>
  );
}

/** Starts a fresh conversation. With something in the chat, a light confirm first; the old one stays on disk. */
function NewChat({ hasContent, busy, resetting, onReset }: { hasContent: boolean; busy: boolean; resetting: boolean; onReset: () => void }) {
  const [open, setOpen] = useState(false);
  const { instant, trigger, content } = useInstant();

  const button = (
    <LoadingButton
      variant="ghost"
      size="sm"
      loading={resetting}
      disabled={busy || (!hasContent && !resetting)}
      onClick={hasContent ? undefined : onReset}
      {...(hasContent ? trigger : {})}
    >
      <SquarePen strokeWidth={1.75} aria-hidden />
      New chat
    </LoadingButton>
  );

  if (!hasContent || busy) {
    return busy ? (
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={0} className="rounded-sm">
            {button}
          </span>
        </TooltipTrigger>
        <TooltipContent>Stop the agent first</TooltipContent>
      </Tooltip>
    ) : (
      button
    );
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{button}</PopoverTrigger>
      <PopoverContent instant={instant} side="top" align="start" className="w-72 p-3" {...content}>
        <p className="text-body font-medium text-fg">Start a new chat?</p>
        <p className="mt-1 text-caption text-fg-secondary">The agent starts fresh and won't remember this conversation. It stays saved on disk.</p>
        <div className="mt-3 flex justify-end gap-2">
          <Button size="sm" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            size="sm"
            onClick={() => {
              setOpen(false);
              onReset();
            }}
          >
            New chat
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
