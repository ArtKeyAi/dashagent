import type { AppEvent, SuiteId } from '@dashagent/types';
import { app, BrowserWindow, nativeImage, type Input, type WebContents } from 'electron';
import { guardDashboardWindow } from './dashboard';
import type { SuiteIconFiles } from './icon-render';
import { suiteAppUserModelId } from './identity';
import { sendEvent } from './ipc';
import { displayName } from './shortcut-files';
import { createMainWindow, createSuiteWindow } from './window';

/** A suite's name and icon for its window. Null when the suite is gone (its page then says so). */
export type SuiteLook = { name: string; icon: SuiteIconFiles } | null;

/**
 * The app's windows (M6e): the main window, and at most one window per suite. Every one of them is trusted with the
 * app API and gets every event; a dashboard frame inside them is neither.
 */
export function createWindows(deps: { look: (suiteId: SuiteId) => Promise<SuiteLook>; relaunchCommand: (suiteId: SuiteId) => string }) {
  let main: BrowserWindow | null = null;
  const suites = new Map<SuiteId, BrowserWindow>();
  /** The name each suite window was last dressed with, so a rename re-dresses only that one. */
  const dressed = new Map<SuiteId, string>();

  const alive = (window: BrowserWindow | null): window is BrowserWindow => !!window && !window.isDestroyed();
  const all = (): BrowserWindow[] => [main, ...suites.values()].filter(alive);

  function front(window: BrowserWindow): void {
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  }

  /** Ctrl+Q (Cmd+Q on macOS) quits from any window. Electron's default menu has no quit shortcut on Windows. */
  function watch(window: BrowserWindow): void {
    guardDashboardWindow(window);
    window.webContents.on('before-input-event', (event, input) => {
      if (!isQuitKey(input)) return;
      event.preventDefault();
      app.quit();
    });
  }

  /** Opens the main window, or brings it to the front. With a suite, the window opens on it (`#suite=<id>`). */
  function showMain(suiteId?: SuiteId): void {
    const hash = suiteId ? `suite=${suiteId}` : undefined;
    if (alive(main)) {
      front(main);
      // Only the fragment changes, so the page isn't reloaded. A page that hasn't loaded yet has no URL to change.
      const current = main.webContents.getURL();
      if (hash && current) {
        const url = new URL(current);
        url.hash = hash;
        void main.webContents.loadURL(url.toString()).catch(() => {});
      }
      return;
    }
    const window = createMainWindow(hash);
    main = window;
    watch(window);
    window.on('closed', () => {
      if (main === window) main = null;
    });
  }

  /** On Windows: the suite's own taskbar button, icon and relaunch command (what a pinned button starts). */
  function setDetails(suiteId: SuiteId, window: BrowserWindow, look: SuiteLook): void {
    if (process.platform !== 'win32') return;
    window.setAppDetails({
      appId: suiteAppUserModelId(suiteId),
      relaunchCommand: deps.relaunchCommand(suiteId),
      relaunchDisplayName: look ? displayName(look.name) : 'Dashagent',
      ...(look ? { appIconPath: look.icon.ico, appIconIndex: 0 } : {}),
    });
  }

  async function dress(suiteId: SuiteId, window: BrowserWindow): Promise<void> {
    const look = await deps.look(suiteId).catch((error: unknown) => {
      console.warn(`[main] Couldn't dress the window of suite ${suiteId}: ${(error as Error).message}`);
      return null;
    });
    if (!look || window.isDestroyed()) return;
    window.setTitle(displayName(look.name));
    window.setIcon(nativeImage.createFromPath(process.platform === 'win32' ? look.icon.ico : look.icon.png));
    setDetails(suiteId, window, look);
    dressed.set(suiteId, look.name);
  }

  /** Opens the suite's own window, or brings it to the front. It takes the suite's name and icon once they're known. */
  function showSuite(suiteId: SuiteId): void {
    const open = suites.get(suiteId);
    if (alive(open ?? null)) {
      front(open!);
      return;
    }
    const window = createSuiteWindow(suiteId);
    suites.set(suiteId, window);
    // Before the window shows, so its taskbar button never starts in Dashagent's group.
    setDetails(suiteId, window, null);
    watch(window);
    window.on('closed', () => {
      if (suites.get(suiteId) !== window) return;
      suites.delete(suiteId);
      dressed.delete(suiteId);
    });
    void dress(suiteId, window);
  }

  return {
    showMain,
    showSuite,
    all,
    /** The window a dialog belongs to: the focused one, else the main window. */
    focused: (): BrowserWindow | null => all().find((window) => window.isFocused()) ?? (alive(main) ? main : null),
    isTrusted: (sender: WebContents) => all().some((window) => window.webContents === sender),
    broadcast(event: AppEvent): void {
      for (const window of all()) sendEvent(window, event);
    },
    /** True while one of the app's windows is in front: notifications then stay quiet. */
    isActive: () => all().some((window) => window.isVisible() && !window.isMinimized() && window.isFocused()),
    /** Follows `suites.changed`: an open suite window takes a new name and icon. */
    onSuites(list: ReadonlyArray<{ id: SuiteId; name: string }>): void {
      for (const suite of list) {
        const window = suites.get(suite.id);
        if (alive(window ?? null) && dressed.get(suite.id) !== suite.name) void dress(suite.id, window!);
      }
    },
  };
}

function isQuitKey(input: Input): boolean {
  const modifier = process.platform === 'darwin' ? input.meta && !input.control : input.control && !input.meta;
  return input.type === 'keyDown' && modifier && !input.alt && !input.shift && input.key.toLowerCase() === 'q';
}

export type Windows = ReturnType<typeof createWindows>;
