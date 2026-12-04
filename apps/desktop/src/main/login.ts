import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { app } from 'electron';
import { APP_ID, isTestInstance } from './identity';

/** Starts Halfdesk in the tray with no window. Start at login passes it. */
export const HIDDEN_ARG = '--hidden';

/** Linux: named like the desktop entry electron-builder installs (`executableName`). */
const AUTOSTART_FILE = 'halfdesk.desktop';

/**
 * True when this launch opens no window: `--hidden`, or macOS opened Halfdesk at login. A macOS login item takes no
 * arguments, and Electron 44 dropped `openAsHidden`, so macOS (13 and later) tells with `wasOpenedAtLogin`.
 */
export function startsHidden(argv: readonly string[]): boolean {
  if (argv.includes(HIDDEN_ARG)) return true;
  return process.platform === 'darwin' && app.getLoginItemSettings().wasOpenedAtLogin;
}

/**
 * Turns start at login on or off: a login item on Windows and macOS, an XDG autostart entry on Linux. The user's own
 * call (`app.setSettings`, from Settings or the chat) reaches this, and the first start registers the default once. A
 * development run leaves the OS alone, since it would register the bare Electron binary. So does a done-check instance
 * (the update-test build and the update self-test are ones too), which would start the installed app on the user's
 * real data at login: on Linux it writes its entry in its own data folder instead, where the check can read it.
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
  // Windows only: the Run value starts the installed exe (`process.execPath`) with `--hidden`, and is named after the
  // app id so the uninstaller can remove it (build/installer.nsh). `args` must match to turn the item off again.
  app.setLoginItemSettings({ openAtLogin: on, args: [HIDDEN_ARG], name: APP_ID });
}

async function writeAutostart(on: boolean): Promise<void> {
  // `appData` is $XDG_CONFIG_HOME, or ~/.config.
  const dir = isTestInstance() ? join(app.getPath('userData'), 'test-autostart') : join(app.getPath('appData'), 'autostart');
  const file = join(dir, AUTOSTART_FILE);
  if (!on) {
    await rm(file, { force: true });
    return;
  }
  await mkdir(dir, { recursive: true });
  // An AppImage runs from a temporary mount, so its entry starts the AppImage file itself. The .deb's is
  // /opt/Halfdesk/halfdesk.
  await writeFile(file, autostartEntry(process.env['APPIMAGE'] || process.execPath));
}

/** `TryExec`: the session skips the entry once the app is removed or the AppImage deleted. */
export function autostartEntry(executable: string): string {
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Name=Halfdesk',
    `TryExec=${executable.replace(/\\/g, '\\\\')}`,
    `Exec=${desktopExecArg(executable)} ${HIDDEN_ARG}`,
    'Terminal=false',
    'X-GNOME-Autostart-enabled=true',
    '',
  ].join('\n');
}

/**
 * Quotes a path for a desktop entry's `Exec` key (freedesktop Desktop Entry spec): inside quotes `"`, `` ` ``, `$` and
 * `\` take a backslash; the value is a string too, so every backslash is doubled again; `%` starts a field code.
 */
export function desktopExecArg(path: string): string {
  const quoted = `"${path.replace(/["`$\\]/g, '\\$&')}"`;
  return quoted.replace(/\\/g, '\\\\').replace(/%/g, '%%');
}
