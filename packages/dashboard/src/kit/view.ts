import { VIEW_LIMIT, VIEW_TEXT_LIMIT, type FrameView } from '../protocol';

/** How long after the frame connects a control may still take its saved value: the first render and its data. */
export const RESTORE_MS = 8000;

export interface ViewEntry {
  start: string;
  now: string;
}

/**
 * The frame's view (`FrameView`): where the user is, so a reload opens there. The saved entries come from the host's
 * hello and each is taken once, only in the first seconds, so a form that opens later never gets an old value. The
 * live ones go back to the host, the whole view at once, as they change.
 */
export function createViewStore(now: () => number = Date.now) {
  let saved = new Map<string, ViewEntry>();
  const live = new Map<string, ViewEntry>();
  let send: ((view: FrameView) => void) | null = null;
  let startedAt = now();
  let queued = false;

  return {
    start(initial: FrameView | undefined, sender: (view: FrameView) => void): void {
      saved = new Map(Object.entries(initial ?? {}));
      live.clear();
      for (const [key, entry] of saved) live.set(key, entry);
      send = sender;
      startedAt = now();
    },
    /**
     * The value a control should show instead of `start`, once. Only when it starts where it started in the frame
     * before (so the saved value is the user's choice, not data that has moved since), or `always` (the page).
     */
    take(key: string, start: string, always = false): string | undefined {
      const entry = saved.get(key);
      saved.delete(key);
      if (!entry || now() - startedAt > RESTORE_MS) return undefined;
      if (!always && entry.start !== start) return undefined;
      return entry.now === start ? undefined : entry.now;
    },
    /** A control's value changed (null: forget it). The oldest entries go past the limit. */
    note(key: string, entry: ViewEntry | null): void {
      if (key.length > VIEW_TEXT_LIMIT || (entry && (entry.start.length > VIEW_TEXT_LIMIT || entry.now.length > VIEW_TEXT_LIMIT))) return;
      live.delete(key);
      if (entry) live.set(key, entry);
      while (live.size > VIEW_LIMIT) live.delete(live.keys().next().value!);
      if (queued || !send) return;
      queued = true;
      queueMicrotask(() => {
        queued = false;
        send?.(Object.fromEntries(live));
      });
    },
  };
}

/** The frame's one view; the runtime starts it with the host's hello. */
export const view = createViewStore();
