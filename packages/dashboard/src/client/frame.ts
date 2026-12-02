import { isBenignError, type ConsoleMessage, type ErrorMessage, type FrameKey, type KeyMessage } from '../protocol';

/**
 * The frame's own wiring: which keys go to the host, uncaught errors, and preview URLs. Browser only.
 */

const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

function isTyping(target: EventTarget | null): boolean {
  if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

/** A closed select's trigger (`role="combobox"`, the kit's `Select`) picks an option by its first letter. */
function takesLetters(target: EventTarget | null): boolean {
  if (isTyping(target)) return true;
  return typeof HTMLElement !== 'undefined' && target instanceof HTMLElement && target.getAttribute('role') === 'combobox';
}

/** A dialog, menu or listbox open in the frame owns Escape. */
function layerOpen(): boolean {
  return document.querySelector('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]') !== null;
}

/**
 * The app's single letters: E (Describe a change), F (Full window), A (Approvals), H (History), C (Chat) and P (Edit
 * the suite).
 */
const LETTERS = ['e', 'f', 'a', 'h', 'c', 'p'] as const;
type Letter = (typeof LETTERS)[number];
const isLetter = (key: string): key is Letter => (LETTERS as readonly string[]).includes(key);

/** The host shortcut a key press stands for, or null when it belongs to the dashboard. Exported for tests. */
export function hostKey(
  event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'defaultPrevented' | 'repeat' | 'target'>,
  mac: boolean,
  layer: boolean,
): FrameKey | null {
  if (event.defaultPrevented || event.repeat || event.altKey) return null;
  const mod = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  const plain = !event.ctrlKey && !event.metaKey;
  // The keyboard shortcuts: `?` and Ctrl/Cmd+/, which take Shift on many layouts, so they come before Shift is ruled out.
  // `?` only when the frame has no use for it, as for the letters below.
  if (event.key === '?') return plain && !layer && !takesLetters(event.target) ? '?' : null;
  if (event.key === '/' && mod) return 'Mod+/';
  if (event.shiftKey) return null;
  const key = event.key.toLowerCase();
  // Escape and the app's letters only when the frame has no use for them: no modifier, no open dialog or menu, and not
  // typing in a field (for a letter, nor on a select that picks by letter).
  if (event.key === 'Escape') return plain && !layer && !isTyping(event.target) ? 'Escape' : null;
  if (isLetter(key)) return plain && !layer && !takesLetters(event.target) ? key : null;
  if (!mod) return null;
  // Ctrl/Cmd+1–6 switch the app's pages (6: Context, M6c), Ctrl/Cmd+, opens its Settings (M6).
  if (['1', '2', '3', '4', '5', '6', ','].includes(event.key)) return `Mod+${event.key}` as FrameKey;
  // Ctrl/Cmd+B expands or narrows the app's sidebar rail; Ctrl/Cmd+J shows or hides its Agents panel.
  if (key === 'b') return 'Mod+b';
  if (key === 'j') return 'Mod+j';
  if (event.key === 'Enter') return 'Mod+Enter';
  return null;
}

/**
 * Passes the host's shortcuts (Escape, E, F, A, H, C, P, `?`, Ctrl/Cmd+1–6, Ctrl/Cmd+B, Ctrl/Cmd+J, Ctrl/Cmd+/,
 * Ctrl/Cmd+comma, Ctrl/Cmd+Enter) out of the frame, so they work while it has focus. Runs after the dashboard's own handlers (it listens on `window`,
 * bubbling), so a dashboard that handles one of these keys calls `preventDefault()` and keeps it.
 */
export function forwardKeys(send: (message: KeyMessage) => void): () => void {
  const onKey = (event: KeyboardEvent) => {
    const plain = !event.ctrlKey && !event.metaKey && !event.altKey;
    const key = hostKey(event, MAC, plain && layerOpen());
    if (!key) return;
    event.preventDefault();
    send({ type: 'key', key });
  };
  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
}

/**
 * Marks how the user last acted in the frame (`data-modality` on `<html>`: `pointer` or `keyboard`), so focus rings
 * show for the keyboard only. Chromium's own `:focus-visible` guess misfires in a cross-origin frame: the first click
 * into it can leave a ring on a tab, and the next tabs inherit it.
 */
export function trackModality(): void {
  const root = document.documentElement;
  window.addEventListener('pointerdown', () => (root.dataset['modality'] = 'pointer'), { capture: true, passive: true });
  window.addEventListener('keydown', () => (root.dataset['modality'] = 'keyboard'), { capture: true, passive: true });
}

const MAX_REPORTS = 20;

/**
 * Collects uncaught errors and unhandled rejections from the dashboard's code. Errors before the host connects are
 * kept and sent once `attach` is called. The same message within a second is sent once.
 */
export function catchErrors() {
  let send: ((message: ErrorMessage) => void) | null = null;
  const queue: ErrorMessage[] = [];
  const recent = new Map<string, number>();
  let sent = 0;

  const report = (error: unknown, componentStack?: string | null) => {
    const message = (error instanceof Error ? error.message : String(error)).slice(0, 4000) || 'Unknown error';
    if (isBenignError(message)) return;
    const stack = error instanceof Error && error.stack ? error.stack.slice(0, 20000) : null;
    const now = Date.now();
    if ((recent.get(message) ?? 0) > now - 1000 || sent >= MAX_REPORTS) return;
    recent.set(message, now);
    sent += 1;
    const item: ErrorMessage = { type: 'error', message, stack, componentStack: componentStack?.trim().slice(0, 10000) || null };
    if (send) send(item);
    else queue.push(item);
  };

  window.addEventListener('error', (event) => report(event.error ?? event.message));
  window.addEventListener('unhandledrejection', (event) => report(event.reason));

  return {
    report,
    attach(next: (message: ErrorMessage) => void) {
      send = next;
      for (const item of queue.splice(0)) next(item);
    },
  };
}

const CONSOLE_LEVELS = ['debug', 'log', 'info', 'warn', 'error'] as const;
/** At most this many console lines a second reach the host; a render loop's logging can't flood it. */
const CONSOLE_PER_SECOND = 50;

const consoleText = (value: unknown): string => {
  if (typeof value === 'string') return value;
  if (value instanceof Error) return value.stack ?? value.message;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
};

/**
 * M8b: sends the dashboard's console lines to the host, for the developer's log, while still writing them to the
 * console. Only when the host's `hello` asks for it (`dev`).
 */
export function forwardConsole(send: (message: ConsoleMessage) => void) {
  let second = 0;
  let count = 0;
  for (const level of CONSOLE_LEVELS) {
    const original = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      original(...args);
      const now = Math.floor(Date.now() / 1000);
      if (now !== second) [second, count] = [now, 0];
      if (++count > CONSOLE_PER_SECOND) return;
      send({ type: 'console', level, message: args.map(consoleText).join(' ').slice(0, 2000) });
    };
  }
}

/**
 * The URL that previews a file of the suite folder in the frame (`<img>`, `<video>`, `<audio>`), for example
 * `fileUrl('out/cover.png')`. Main serves it after checking the path is inside the folder.
 */
export function fileUrl(path: string): string {
  const clean = path.replace(/\\/g, '/').replace(/^(\.\/)+|^\/+/, '');
  const encoded = clean.split('/').map(encodeURIComponent).join('/');
  return new URL(`files/${encoded}`, location.href).href;
}
