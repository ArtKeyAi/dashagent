/**
 * The app's own writes to a suite folder (M6), so the chat's after-turn sweep only turns the chat agent's edits
 * into a review. Every writer inside the app (the editor, the learning loop, a dashboard's file writes, edit jobs)
 * notes the paths it wrote; the sweep leaves out paths noted since the turn started.
 */

const writes = new Map<string, Map<string, number>>();

/** Paths relative to the suite folder, with forward slashes. */
export function noteAppWrite(suiteId: string, paths: string[], at = Date.now()): void {
  const suite = writes.get(suiteId) ?? new Map<string, number>();
  for (const path of paths) suite.set(path, at);
  writes.set(suiteId, suite);
}

/** The paths the app wrote in the suite at or after `since`. */
export function appWritesSince(suiteId: string, since: number): Set<string> {
  const found = new Set<string>();
  for (const [path, at] of writes.get(suiteId) ?? []) if (at >= since) found.add(path);
  return found;
}
