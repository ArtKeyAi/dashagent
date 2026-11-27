import { useAui } from '@assistant-ui/react';
import type { ChatId } from '@dashagent/types';
import { useEffect } from 'react';
import { useChatActions } from './chat-context';

/**
 * Filling a chat's message box from outside the chat (M6b: Adjust in chat on the dashboard's suggestion bar). The box
 * lives inside the chat's runtime, which may not be mounted or loaded yet, so the text waits here until that chat's
 * `ComposerPrefill` takes it. Nothing is sent: the user finishes the message, and `chat.send` then carries `about`
 * (the suggestion it's about) while the message still starts with the lead this put there.
 */

/** What a message is about, so the chat agent revises that suggestion and not one with a similar title. */
export interface ComposerAbout {
  suggestionId: string;
}

const waiting = new Map<ChatId, { text: string; about: ComposerAbout | null }>();
const abouts = new Map<ChatId, { lead: string; about: ComposerAbout }>();
const listeners = new Set<() => void>();

export function prefillComposer(chatId: ChatId, text: string, about: ComposerAbout | null = null): void {
  waiting.set(chatId, { text, about });
  for (const listener of listeners) listener();
}

/** Rendered once inside a chat's runtime: takes text waiting for this chat and puts it in the box. */
export function ComposerPrefill() {
  const { chatId } = useChatActions();
  const aui = useAui();
  useEffect(() => {
    const take = () => {
      const fill = waiting.get(chatId);
      if (!fill) return;
      waiting.delete(chatId);
      fillComposer(aui, chatId, fill.text, fill.about);
    };
    take();
    listeners.add(take);
    return () => void listeners.delete(take);
  }, [aui, chatId]);
  return null;
}

/** "About the suggestion “…”: " and the like, at the start of the box. */
const LEAD = /^About the suggestion “[^”]*”:\s*/;

/**
 * Puts `text` at the start of the message box and the caret at its end. What the user already typed is kept after
 * it (a lead from an earlier fill is replaced), so a half-written message is never lost.
 */
export function fillComposer(aui: ReturnType<typeof useAui>, chatId: ChatId, text: string, about: ComposerAbout | null = null): void {
  const typed = aui.composer.getState().text.replace(LEAD, '');
  aui.composer.setText(typed.trim() ? `${text}${typed}` : text);
  if (about) abouts.set(chatId, { lead: text.trimEnd(), about });
  else abouts.delete(chatId);
  // After the panel that holds it is open and no longer inert.
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const input = document.querySelector<HTMLTextAreaElement>('[data-chat-composer] textarea');
      input?.focus();
      input?.setSelectionRange(text.length, text.length);
    }),
  );
}

/** The `about` for a message being sent: set while it still starts with the lead Adjust put in the box. */
export function aboutFor(chatId: ChatId, text: string): ComposerAbout | undefined {
  const entry = abouts.get(chatId);
  return entry && text.startsWith(entry.lead) ? entry.about : undefined;
}

/** Once a message went: the next one is about nothing in particular. */
export function forgetAbout(chatId: ChatId): void {
  abouts.delete(chatId);
}
