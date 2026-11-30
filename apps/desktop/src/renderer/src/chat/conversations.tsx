import type { ChatId, ChatSession } from '@dashagent/types';
import { Check, ChevronDown, RotateCw, SquarePen } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  formatAgo,
  Kbd,
  LoadingButton,
  plural,
  Skeleton,
  Spinner,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useInstant,
} from '@dashagent/ui';
import { platform } from '@/lib/api';
import { call, errorMessage } from '@/lib/data';

/** Ctrl+N (⌘N) starts a new chat while focus is in the chat. */
export const newChatKeys = platform === 'darwin' ? '⌘N' : 'Ctrl+N';

export type Pending = 'reset' | 'switch' | null;

type HeaderProps = {
  chatId: ChatId;
  /** The open conversation's title (its first message), null before there's one, undefined while it opens. */
  title: string | null | undefined;
  /** The transcript is open and the service runs. */
  ready: boolean;
  busy: boolean;
  /** Something is in the conversation, so a new chat has something to keep. */
  hasContent: boolean;
  pending: Pending;
  /** Changes when another conversation opens, so the list is fetched afresh. */
  version: number;
  onReset: () => void;
  onSwitch: (sessionId: string) => void;
};

/**
 * The chat's conversations, above the transcript: the open one's title opens the list of kept ones, and New chat
 * starts another. Kept conversations reopen with their own agent session.
 */
export function ChatHeader({ chatId, title, ready, busy, hasContent, pending, version, onReset, onSwitch }: HeaderProps) {
  return (
    <header className="shrink-0 border-b border-border">
      {/* The column of the transcript below: the buttons' labels line up with its 24px edges. */}
      <div className="mx-auto flex h-11 max-w-[688px] items-center justify-between gap-2 px-4">
        <Conversations chatId={chatId} title={title} ready={ready} busy={busy} pending={pending} version={version} onSwitch={onSwitch} />
        <NewChat ready={ready} busy={busy} hasContent={hasContent} pending={pending} onReset={onReset} />
      </div>
    </header>
  );
}

function Conversations({
  chatId,
  title,
  ready,
  busy,
  pending,
  version,
  onSwitch,
}: {
  chatId: ChatId;
  title: string | null | undefined;
  ready: boolean;
  busy: boolean;
  pending: Pending;
  version: number;
  onSwitch: (sessionId: string) => void;
}) {
  const [sessions, setSessions] = useState<ChatSession[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { instant, trigger, content } = useInstant();
  // Only the latest fetch counts.
  const latest = useRef(0);

  // Another conversation opened: the list held from before marks the wrong one as open.
  useEffect(() => setSessions(null), [version]);

  const load = () => {
    const seq = ++latest.current;
    setError(null);
    call('chat.sessions', { chatId }).then(
      (list) => seq === latest.current && setSessions(list),
      (cause: unknown) => {
        if (seq !== latest.current) return;
        setSessions(null);
        setError(errorMessage(cause));
      },
    );
  };

  const label = title ?? 'New chat';

  return (
    <DropdownMenu
      onOpenChange={(open) => {
        if (open) load();
        else latest.current += 1;
      }}
    >
      <DropdownMenuTrigger asChild disabled={!ready}>
        <Button variant="ghost" size="sm" className="min-w-0 shrink justify-start text-fg" aria-label={`${label}. Switch conversation`} {...trigger}>
          {title === undefined ? <Skeleton className="h-3.5 w-28" /> : <span className="truncate">{label}</span>}
          {pending === 'switch' ? <Spinner className="text-fg-tertiary" /> : <ChevronDown className="text-fg-tertiary" strokeWidth={1.75} aria-hidden />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        instant={instant}
        {...content}
        className="max-h-[min(400px,var(--radix-dropdown-menu-content-available-height))] w-72 overflow-y-auto"
      >
        {busy && <p className="px-2 pt-1.5 pb-1 text-caption text-fg-secondary">You can switch when the reply ends.</p>}
        {error ? (
          <>
            <p className="px-2 py-1.5 text-caption text-fg-secondary [overflow-wrap:anywhere]">Couldn't load your conversations: {error}</p>
            <DropdownMenuItem
              onSelect={(event) => {
                event.preventDefault();
                load();
              }}
            >
              <RotateCw strokeWidth={1.75} aria-hidden />
              Try again
            </DropdownMenuItem>
          </>
        ) : sessions === null ? (
          <div aria-busy className="flex flex-col">
            {[0, 1].map((row) => (
              <div key={row} className="flex h-12 flex-col justify-center gap-1.5 px-2">
                <Skeleton className="h-3.5 w-40" />
                <Skeleton className="h-3 w-24" />
              </div>
            ))}
          </div>
        ) : (
          <>
            {sessions.map((session) => (
              // One switch or new chat at a time.
              <SessionItem
                key={session.id}
                session={session}
                disabled={(busy || pending !== null) && !session.current}
                onSelect={() => !session.current && onSwitch(session.id)}
              />
            ))}
            {sessions.length < 2 && (
              <p className="px-2 pt-1 pb-1.5 text-caption text-fg-tertiary">Conversations you leave for a new chat are kept here.</p>
            )}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SessionItem({ session, disabled, onSelect }: { session: ChatSession; disabled: boolean; onSelect: () => void }) {
  const title = session.title ?? (session.current ? 'New chat' : 'Untitled');
  return (
    <DropdownMenuItem disabled={disabled} onSelect={onSelect} className="group h-auto min-h-12 py-1.5" title={session.title && session.title.length > 36 ? session.title : undefined}>
      <span className="min-w-0 flex-1">
        <span className="block truncate">{title}</span>
        <span className="block truncate text-caption text-fg-tertiary tabular-nums group-data-disabled:text-fg-disabled">
          {when(session.at)} · {plural(session.messages, 'message', 'messages')}
        </span>
      </span>
      {session.current && (
        <>
          <Check strokeWidth={2} aria-hidden />
          <span className="sr-only">Open now</span>
        </>
      )}
    </DropdownMenuItem>
  );
}

/** "Just now", "5 minutes ago", "3 Nov 2026". */
function when(at: number): string {
  const text = formatAgo(at).replace(/^on /, '');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Starts a new conversation. The open one is kept in the list, so there's nothing to confirm. */
function NewChat({ ready, busy, hasContent, pending, onReset }: { ready: boolean; busy: boolean; hasContent: boolean; pending: Pending; onReset: () => void }) {
  const resetting = pending === 'reset';
  const disabled = !ready || busy || pending === 'switch' || (!hasContent && !resetting);
  const why = !ready ? null : busy ? 'Stop the agent first' : !hasContent && !resetting ? 'This chat is already new' : null;
  const button = (
    <LoadingButton variant="ghost" size="sm" className="w-7 px-0" aria-label="New chat" loading={resetting} disabled={disabled} onClick={onReset}>
      <SquarePen strokeWidth={1.75} aria-hidden />
    </LoadingButton>
  );
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {disabled ? (
          // A disabled button gets no pointer events; the wrapper keeps the tooltip saying why.
          <span tabIndex={ready ? 0 : -1} className="shrink-0 rounded-sm">
            {button}
          </span>
        ) : (
          button
        )}
      </TooltipTrigger>
      <TooltipContent side="bottom" align="end" className="flex items-center gap-2">
        {why ?? (
          <>
            New chat <Kbd variant="inverse">{newChatKeys}</Kbd>
          </>
        )}
      </TooltipContent>
    </Tooltip>
  );
}
