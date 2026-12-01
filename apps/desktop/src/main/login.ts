import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { app } from 'electron';
import { isTestInstance } from './identity';

/** Starts Dashagent in the tray with no window. Start at login passes it. */
export const HIDDEN_ARG = '--hidden';

/** Linux: named like the desktop entry electron-builder installs (`executableName`). */
const AUTOSTART_FILE = 'dashagent.desktop';

/** True when this launch opens no window: `--hidden`, or macOS opened Dashagent at login. */
export function startsHidden(argv: readonly string[]): boolean {
  if (argv.includes(HIDDEN_ARG)) return true;
  return process.platform === 'darwin' && app.getLoginItemSettings().wasOpenedAtLogin;
}

/**
 * Turns start at login on or off: a login item on Windows and macOS, an XDG autostart entry on Linux. Only the user's
 * own call (`app.setSettings`) reaches this. A development run leaves the OS alone, since it would register the bare
 * Electron binary. So does a done-check instance, which would start the installed app on the user's real data at
 * login: on Linux it writes its entry in its own data folder instead, where the check can read it.
 */
export async function setStartAtLogin(on: boolean): Promise<void> {
  if (!app.isPackaged) {
    console.warn('[main] Not packaged: start at login is saved but not registered with the OS.');
    return;
  }
  if (process.platform === 'linux') {
    await writeAutostart(on);
    return;
  }
  if (isTestInstance()) {
    console.warn('[main] Test instance: start at login is saved but not registered with the OS.');
    return;
  }
  // `args` is used on Windows only, where it must match to turn the item off again.
  app.setLoginItemSettings({ openAtLogin: on, args: [HIDDEN_ARG] });
}

/** `appData` is $XDG_CONFIG_HOME, or ~/.config. */
const autostartDir = () => (isTestInstance() ? join(app.getPath('userData'), 'test-autostart') : join(app.getPath('appData'), 'autostart'));

/** An AppImage runs from a temporary mount, so its entry starts the AppImage file itself. */
const autostartTarget = () => process.env['APPIMAGE'] || process.execPath;

async function writeAutostart(on: boolean): Promise<void> {
  const file = join(autostartDir(), AUTOSTART_FILE);
  if (!on) {
    await rm(file, { force: true });
    return;
  }
  await mkdir(autostartDir(), { recursive: true });
  await writeFile(file, autostartEntry(autostartTarget()));
}

/**
 * Linux, at each start: an AppImage's path changes when it updates (its file name holds the version) or is moved, so
 * an existing autostart entry is pointed at it again. Only its `Exec` line changes; anything else the user set stays.
 */
export async function followAutostart(): Promise<void> {
  if (!app.isPackaged || process.platform !== 'linux') return;
  const file = join(autostartDir(), AUTOSTART_FILE);
  const entry = await readFile(file, 'utf8').catch(() => null);
  if (entry === null) return;
  const next = withExec(entry, autostartTarget());
  if (next !== entry) await writeFile(file, next);
}

const execLine = (executable: string) => `Exec=${desktopExecArg(executable)} ${HIDDEN_ARG}`;

/** The entry with its `Exec` line starting `executable`. */
export function withExec(entry: string, executable: string): string {
  return entry.replace(/^Exec=.*$/m, () => execLine(executable));
}

export function autostartEntry(executable: string): string {
  return ['[Desktop Entry]', 'Type=Application', 'Name=Dashagent', execLine(executable), 'Terminal=false', 'X-GNOME-Autostart-enabled=true', ''].join('\n');
}

/**
 * Quotes a path for a desktop entry's `Exec` key (freedesktop Desktop Entry spec): inside quotes `"`, `` ` ``, `$` and
 * `\` take a backslash; the value is a string too, so every backslash is doubled again; `%` starts a field code.
 */
export function desktopExecArg(path: string): string {
  const quoted = `"${path.replace(/["`$\\]/g, '\\$&')}"`;
  return quoted.replace(/\\/g, '\\\\').replace(/%/g, '%%');
}
