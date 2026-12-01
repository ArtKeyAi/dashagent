import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Electron and the filesystem are mocked: these tests never touch a real login item or autostart folder.
const electron = vi.hoisted(() => ({
  app: {
    isPackaged: true,
    setLoginItemSettings: vi.fn(),
    getLoginItemSettings: vi.fn(() => ({ wasOpenedAtLogin: false })),
    getPath: vi.fn(() => '/home/me/.config'),
  },
}));
const fs = vi.hoisted(() => ({
  mkdir: vi.fn(async () => undefined),
  readFile: vi.fn(async (): Promise<string> => {
    throw Object.assign(new Error('no entry'), { code: 'ENOENT' });
  }),
  rm: vi.fn(async () => undefined),
  writeFile: vi.fn(async () => undefined),
}));
vi.mock('electron', () => electron);
vi.mock('node:fs/promises', () => fs);

const { autostartEntry, desktopExecArg, followAutostart, setStartAtLogin, startsHidden } = await import('./login');

const realPlatform = process.platform;
const setPlatform = (platform: NodeJS.Platform) => Object.defineProperty(process, 'platform', { value: platform });

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  setPlatform(realPlatform);
  electron.app.isPackaged = true;
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('start at login', () => {
  it('registers a Windows or macOS login item that starts hidden, and removes it', async () => {
    setPlatform('win32');
    await setStartAtLogin(true);
    await setStartAtLogin(false);
    expect(electron.app.setLoginItemSettings.mock.calls).toEqual([
      [{ openAtLogin: true, args: ['--hidden'] }],
      [{ openAtLogin: false, args: ['--hidden'] }],
    ]);
    expect(fs.writeFile).not.toHaveBeenCalled();
  });

  it('writes the Linux autostart entry for the AppImage, and removes it', async () => {
    setPlatform('linux');
    vi.stubEnv('APPIMAGE', '/home/me/Apps/Dash agent.AppImage');
    const file = join('/home/me/.config', 'autostart', 'dashagent.desktop');

    await setStartAtLogin(true);
    expect(fs.writeFile).toHaveBeenCalledWith(file, expect.stringContaining('\nExec="/home/me/Apps/Dash agent.AppImage" --hidden\n'));

    await setStartAtLogin(false);
    expect(fs.rm).toHaveBeenCalledWith(file, { force: true });
    expect(electron.app.setLoginItemSettings).not.toHaveBeenCalled();
  });

  it('points an existing Linux entry at the AppImage after an update renamed it, keeping what the user changed', async () => {
    setPlatform('linux');
    const file = join('/home/me/.config', 'autostart', 'dashagent.desktop');
    const old = autostartEntry('/home/me/Apps/Dashagent-1.0.0-x86_64.AppImage').replace('X-GNOME-Autostart-enabled=true', 'X-GNOME-Autostart-enabled=false');
    fs.readFile.mockResolvedValueOnce(old);
    vi.stubEnv('APPIMAGE', '/home/me/Apps/Dashagent-1.0.1-x86_64.AppImage');

    await followAutostart();
    expect(fs.writeFile).toHaveBeenCalledWith(file, old.replace('1.0.0', '1.0.1'));

    // No entry (start at login is off): nothing is written.
    fs.writeFile.mockClear();
    await followAutostart();
    expect(fs.writeFile).not.toHaveBeenCalled();
  });

  it('leaves the OS alone in a development run', async () => {
    electron.app.isPackaged = false;
    for (const platform of ['win32', 'darwin', 'linux'] as const) {
      setPlatform(platform);
      await setStartAtLogin(true);
    }
    expect(electron.app.setLoginItemSettings).not.toHaveBeenCalled();
    expect(fs.writeFile).not.toHaveBeenCalled();
  });

  it('quotes the Exec path as the desktop entry spec asks', () => {
    expect(desktopExecArg(String.raw`/opt/a "b"/$x\y%`)).toBe(String.raw`"/opt/a \\"b\\"/\\$x\\\\y%%"`);
  });

  it('starts hidden with --hidden wherever Chromium put it', () => {
    setPlatform('win32');
    expect(startsHidden(['--allow-file-access-from-files', '--hidden', 'C:\\app'])).toBe(true);
    expect(startsHidden(['C:\\app'])).toBe(false);
  });
});
