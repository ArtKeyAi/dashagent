/**
 * Unsaved edits ask before they're dropped (M6, the pipeline editor). The view holding a draft registers a guard;
 * anything that would unmount it (the sidebar, Ctrl+1–5, opening another pipeline, Back) passes what it was about to
 * do to `whenLeaving`, which runs it at once, or after the user agrees to discard the draft.
 */
interface LeaveGuard {
  dirty: () => boolean;
  /** Shows the guard's own "Discard unsaved changes?" and calls `proceed` on Discard. */
  ask: (proceed: () => void) => void;
}

let current: LeaveGuard | null = null;

export function setLeaveGuard(guard: LeaveGuard): () => void {
  current = guard;
  return () => {
    if (current === guard) current = null;
  };
}

export function whenLeaving(proceed: () => void): void {
  if (current?.dirty()) current.ask(proceed);
  else proceed();
}
