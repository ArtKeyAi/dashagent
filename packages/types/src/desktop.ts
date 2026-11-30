import { z } from 'zod';
import { SuiteId } from './suites';
import type { Contract } from './rpc';

/**
 * M6e: a suite as its own desktop app. Only main can write a shortcut or open a window, so the chat's tools ask the
 * orchestrator, which asks main with a `suites.desktop` event and waits for main's `system.desktopDone`. The UI calls
 * main directly (`app.createShortcut`, `app.openSuiteWindow`).
 */

/**
 * Where a suite's shortcuts went, as absolute paths. macOS has no Desktop shortcut, so `desktop` is null there.
 * `already` is true when every one of them was there before: nothing new was made.
 */
export const SuiteShortcuts = z.object({ desktop: z.string().nullable(), menu: z.string().nullable(), already: z.boolean() });
export type SuiteShortcuts = z.infer<typeof SuiteShortcuts>;

export const DesktopAction = z.enum(['shortcut', 'window']);
export type DesktopAction = z.infer<typeof DesktopAction>;

export const desktopApi = {
  /** Puts the suite on the Desktop and in the Start menu (an app-menu entry on Linux, `~/Applications` on macOS). */
  'suites.createShortcut': { params: z.object({ suiteId: SuiteId }), result: SuiteShortcuts },
  /** Opens the suite in a window of its own, or brings that window to the front. */
  'suites.openWindow': { params: z.object({ suiteId: SuiteId }), result: z.object({}) },
  /** Main's answer to a `suites.desktop` event: an error, or where the shortcuts went (null for a window). */
  'system.desktopDone': {
    params: z.object({ requestId: z.string().min(1).max(100), error: z.string().max(2000).nullable(), shortcuts: SuiteShortcuts.nullable() }),
    result: z.object({}),
  },
} satisfies Contract;
export type DesktopApi = typeof desktopApi;

/** The orchestrator asks main to do one desktop action for a suite; main answers with `system.desktopDone`. */
export const SuiteDesktopRequest = z.object({ requestId: z.string(), suiteId: SuiteId, action: DesktopAction });
export type SuiteDesktopRequest = z.infer<typeof SuiteDesktopRequest>;
