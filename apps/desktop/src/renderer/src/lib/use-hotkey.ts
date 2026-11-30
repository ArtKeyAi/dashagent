import { useEffect, useRef } from 'react';

export function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

/**
 * A page shortcut. A plain key (for example "r") fires only when the user isn't typing and no dialog or menu is open;
 * `mod` asks for Ctrl (⌘ on macOS) and fires anywhere on the page.
 */
export function useHotkey(key: string, handler: () => void, { mod = false, enabled = true } = {}) {
  const latest = useRef(handler);
  latest.current = handler;

  useEffect(() => {
    if (!enabled) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat || event.altKey || event.shiftKey || event.key.toLowerCase() !== key) return;
      const modifier = event.ctrlKey || event.metaKey;
      if (mod !== modifier) return;
      if (!mod && (isTyping(event.target) || document.querySelector('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]'))) {
        return;
      }
      event.preventDefault();
      latest.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [key, mod, enabled]);
}

/** Runs `callback` when the app window regains focus, while `enabled`. */
export function useOnWindowFocus(callback: () => void, enabled: boolean) {
  const latest = useRef(callback);
  latest.current = callback;

  useEffect(() => {
    if (!enabled) return;
    const onFocus = () => latest.current();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [enabled]);
}
