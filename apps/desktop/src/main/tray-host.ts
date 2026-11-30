import { execFile } from 'node:child_process';

/** The bus name a StatusNotifier host (the tray on KDE, and on GNOME with the AppIndicator extension) registers. */
const WATCHER = 'org.kde.StatusNotifierWatcher';
const TIMEOUT_MS = 2_000;

/**
 * Whether the desktop shows Dashagent's tray icon. Windows and macOS always do. Plain GNOME (Fedora, Debian) shows none:
 * it hosts tray icons only through an extension (Ubuntu ships one), and Chromium's fallback icon shows nowhere on it.
 * Other Linux desktops show one, through StatusNotifier or the older XEmbed tray.
 */
export async function hasTray(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): Promise<boolean> {
  if (platform !== 'linux' || !isGnome(env)) return true;
  return (await hasBusName(WATCHER)) ?? false;
}

/** `XDG_CURRENT_DESKTOP` is a colon-separated list, such as `ubuntu:GNOME`. */
export function isGnome(env: NodeJS.ProcessEnv): boolean {
  return (env['XDG_CURRENT_DESKTOP'] ?? '').split(':').some((name) => name.trim().toUpperCase() === 'GNOME');
}

/** True or false from `gdbus` (`(true,)`) or `dbus-send` (`boolean true`); null when neither answers. */
export function parseHasOwner(output: string): boolean | null {
  const answer = /\b(true|false)\b/.exec(output)?.[1];
  return answer === undefined ? null : answer === 'true';
}

/** Asks the session bus whether `name` has an owner, through whichever command-line client the system has. */
async function hasBusName(name: string): Promise<boolean | null> {
  const clients: Array<[string, string[]]> = [
    ['gdbus', ['call', '--session', '--dest', 'org.freedesktop.DBus', '--object-path', '/org/freedesktop/DBus', '--method', 'org.freedesktop.DBus.NameHasOwner', name]],
    ['dbus-send', ['--session', '--print-reply=literal', '--dest=org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus.NameHasOwner', `string:${name}`]],
  ];
  for (const [command, args] of clients) {
    const output = await new Promise<string | null>((resolve) => {
      execFile(command, args, { timeout: TIMEOUT_MS }, (error, stdout) => resolve(error ? null : stdout));
    });
    const answer = output === null ? null : parseHasOwner(output);
    if (answer !== null) return answer;
  }
  return null;
}
