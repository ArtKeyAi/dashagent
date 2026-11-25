import { useEffect, useRef } from 'react';

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

/**
 * A bare-key page shortcut (DESIGN.md: R to run). It fires only while you aren't typing and no dialog, menu or list
 * is open in the dashboard.
 */
export function useHotkey(key: string, handler: () => void, enabled = true) {
  const latest = useRef(handler);
  latest.current = handler;

  useEffect(() => {
    if (!enabled) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.altKey || event.shiftKey || event.ctrlKey || event.metaKey) return;
      if (event.key.toLowerCase() !== key || isTyping(event.target)) return;
      if (document.querySelector('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]')) return;
      event.preventDefault();
      latest.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [key, enabled]);
}

const platform = typeof navigator === 'undefined' ? '' : navigator.platform;

export const revealLabel = /Mac/.test(platform) ? 'Show in Finder' : /Win/.test(platform) ? 'Show in Explorer' : 'Show in folder';

export const modKey = /Mac/.test(platform) ? '⌘' : 'Ctrl';

/**
 * Copies text. The frame's sandbox may refuse the clipboard API, so this falls back to a hidden field and the copy
 * command, which works from a click.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.append(area);
    area.select();
    let copied = false;
    try {
      copied = document.execCommand('copy');
    } catch {
      copied = false;
    }
    area.remove();
    return copied;
  }
}
