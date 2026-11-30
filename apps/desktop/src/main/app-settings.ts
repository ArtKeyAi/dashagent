import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppTheme, UpdateSettings } from '@dashagent/types';

/** Main's own settings, kept in `app-settings.json` in the app's data folder. */
export interface StoredSettings {
  /** Off by default: only the user's own call turns it on. */
  startAtLogin: boolean;
  /** The one-time "Dashagent keeps running in the tray" notice was shown. */
  trayNoticeShown: boolean;
  /** Light, dark, or the system's (the default). */
  theme: AppTheme;
  /** M8: automatic update checks (on by default) and the channel (stable by default). */
  updates: UpdateSettings;
}

const FILE = 'app-settings.json';

/**
 * Reads the settings file. A missing or unreadable file gives the defaults: everything off, the system's theme, and
 * update checks on the stable channel.
 */
export function readAppSettings(dir: string): StoredSettings {
  let raw: unknown = null;
  try {
    raw = JSON.parse(readFileSync(join(dir, FILE), 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn(`[main] ${FILE} is unreadable; using defaults.`);
  }
  const value = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const theme = value['theme'] === 'light' || value['theme'] === 'dark' ? value['theme'] : 'system';
  const updates = typeof value['updates'] === 'object' && value['updates'] !== null ? (value['updates'] as Record<string, unknown>) : {};
  return {
    startAtLogin: value['startAtLogin'] === true,
    trayNoticeShown: value['trayNoticeShown'] === true,
    theme,
    updates: { autoCheck: updates['autoCheck'] !== false, channel: updates['channel'] === 'beta' ? 'beta' : 'stable' },
  };
}

/** Writes through a temporary file, so a crash mid-write never leaves half a file. */
export function writeAppSettings(dir: string, settings: StoredSettings): void {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, FILE);
  writeFileSync(`${path}.tmp`, `${JSON.stringify(settings, null, 2)}\n`);
  renameSync(`${path}.tmp`, path);
}

export function createSettingsStore(dir: string) {
  let current = readAppSettings(dir);
  return {
    get: (): StoredSettings => current,
    update(patch: Partial<StoredSettings>): StoredSettings {
      const next = { ...current, ...patch };
      writeAppSettings(dir, next);
      current = next;
      return current;
    },
  };
}

export type SettingsStore = ReturnType<typeof createSettingsStore>;
