import type { ContextInfo, ContextItem, ContextScope, StepContextSummary } from '@dashagent/types';
import { File, FileImage, FileText, Globe, type LucideIcon } from 'lucide-react';
import { formatBytes } from '@dashagent/ui';

/** The file picker's title. The demo data answers this title with a file worth adding to context. */
export const PICK_TITLE = 'Add a file to context';

const IMAGE = /\.(png|jpe?g|gif|webp|svg|bmp|heic|avif)$/i;

export function itemIcon(item: ContextItem): LucideIcon {
  if (item.kind === 'page') return Globe;
  if (item.text) return FileText;
  return IMAGE.test(item.name) ? FileImage : File;
}

/** An address without its scheme, for a row: "bhived.com/pricing". */
export function siteOf(url: string): string {
  return url.replace(/^https?:\/\//i, '').replace(/\/$/, '');
}

/** "a", "a and b", "a, b and c", "a, b, c and 4 more". */
export function listNames(names: string[], shown = 3): string {
  if (names.length <= 1) return names[0] ?? '';
  if (names.length <= shown) return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  return `${names.slice(0, shown).join(', ')} and ${names.length - shown} more`;
}

/** What an item's place in the prompt is, when it isn't sent inline: null when it is. */
export function itemDelivery(scope: ContextScope, info: ContextInfo, item: ContextItem): 'path' | 'notSent' | null {
  const over = info.sent.over.includes(item.name);
  if (scope.kind === 'app') return over || !item.text ? 'notSent' : null;
  return over || !item.text ? 'path' : null;
}

/** "Each agent gets 12 KB of 64 KB" (an agent's own editor: "This agent gets…"). */
export function budgetText(scope: ContextScope, sent: ContextInfo['sent']): string {
  const who = scope.kind === 'step' ? 'This agent gets' : 'Each agent gets';
  return `${who} ${formatBytes(Math.min(sent.bytes, sent.budget))} of ${formatBytes(sent.budget)}`;
}

/** The calm notice under the budget when something didn't fit, naming what. */
export function overText(scope: ContextScope, over: string[]): string {
  const names = listNames(over);
  if (scope.kind === 'app') {
    return `Over the budget: ${names} ${over.length === 1 ? 'isn’t' : 'aren’t'} sent to the agents. App-wide text has to fit; a suite’s or an agent’s files are read by their path instead.`;
  }
  return `Over the budget: ${names}. A suite’s or an agent’s file is read by its path instead; an app-wide one isn’t sent.`;
}

/** A step's row badge: "Notes", "2 items", "Notes, 2 items". Null when it has no context. */
export function stepBadge(summary: StepContextSummary | undefined): string | null {
  if (!summary) return null;
  const items = summary.items > 0 ? `${summary.items} ${summary.items === 1 ? 'item' : 'items'}` : null;
  if (summary.notes && items) return `Notes, ${items}`;
  return summary.notes ? 'Notes' : items;
}

/** The notes field's example, by scope (DESIGN.md: an empty view says what belongs there). */
export function notesPlaceholder(scope: ContextScope): string {
  if (scope.kind === 'app') {
    return 'Your product, audience and voice. For example: We sell handmade ceramics to cafés in the UK. Plain, friendly English; no jargon.';
  }
  if (scope.kind === 'suite') return 'What every agent of this suite should know. For example: Posts go out on Tuesdays and link to the docs, not the home page.';
  return 'What only this agent should know. For example: Keep titles under 60 characters.';
}

/** Client-side check before a fetch: the contract takes an http(s) URL of at most 2,048 characters. */
export function checkUrl(text: string): { url: string } | { error: string } {
  const trimmed = text.trim();
  if (!trimmed) return { error: 'Enter the page’s address.' };
  // `example.com:8080/pricing` has a port, not a scheme: only `scheme://` counts as one.
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return { error: 'That isn’t a web address. Paste one like https://example.com/pricing.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return { error: 'Only http and https pages can be added.' };
  if (!parsed.hostname.includes('.') && parsed.hostname !== 'localhost') {
    return { error: 'That address has no domain. Paste one like https://example.com/pricing.' };
  }
  if (withScheme.length > 2048) return { error: `That address is ${withScheme.length.toLocaleString()} characters; the most is 2,048.` };
  return { url: withScheme };
}

/**
 * A page fetch's error in plain words. Node's own "fetch failed" (no answer at all: a wrong address, no connection, a
 * blocked site) says nothing a person can act on; every other reason the orchestrator gives is already readable.
 */
export function pageFetchError(message: string): string {
  if (!/\bfetch failed\.?$/i.test(message.trim())) return message;
  return 'Couldn’t reach the page. Check the address and your internet connection, then try again.';
}
