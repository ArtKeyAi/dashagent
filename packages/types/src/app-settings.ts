import { z } from 'zod';
import type { Contract } from './rpc';

/**
 * The app's own settings, kept by main (M6): the theme and start at login. The UI calls main (`app.settings`,
 * `app.setSettings`). The chat's tools ask the orchestrator, which asks main with an `app.settingsRequest` event and
 * waits for main's `system.settingsDone`, as the updates do.
 */

/** Light or dark: `system` follows the operating system's setting, the default. */
export const AppTheme = z.enum(['system', 'light', 'dark']);
export type AppTheme = z.infer<typeof AppTheme>;

export const AppSettings = z.object({
  /**
   * Starts Halfdesk in the tray at login, with no window. On until the user turns it off (the user's answer,
   * 2026-12-04); a test instance or a development run never registers it.
   */
  startAtLogin: z.boolean(),
  /** Applies to every window, suite windows and dashboards included. */
  theme: AppTheme,
  /** False on a desktop that shows no tray icons (plain GNOME): closing the window keeps Halfdesk running with no icon. */
  tray: z.boolean(),
});
export type AppSettings = z.infer<typeof AppSettings>;

export const AppSettingsChange = z.object({ startAtLogin: z.boolean().optional(), theme: AppTheme.optional() });
export type AppSettingsChange = z.infer<typeof AppSettingsChange>;

/** The orchestrator asks main to read (no `change`) or change the settings; main answers with `system.settingsDone`. */
export const AppSettingsRequest = z.object({ requestId: z.string(), change: AppSettingsChange.optional() });
export type AppSettingsRequest = z.infer<typeof AppSettingsRequest>;

/** The chat's methods on the orchestrator. Each waits for main's answer, so it reports what really happened. */
export const appSettingsApi = {
  'settings.get': { params: z.object({}), result: AppSettings },
  'settings.set': { params: AppSettingsChange, result: AppSettings },
  /** Main's answer to an `app.settingsRequest` event. */
  'system.settingsDone': {
    params: z.object({ requestId: z.string().min(1).max(100), error: z.string().max(2000).nullable(), settings: AppSettings.nullable() }),
    result: z.object({}),
  },
} satisfies Contract;
