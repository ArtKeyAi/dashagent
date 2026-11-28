import type { PipelineId } from '@dashagent/types';
import { app, BrowserWindow, nativeTheme, type Input, type WebContents } from 'electron';
import { createSettingsStore } from './app-settings';
import { createBackground, type Background } from './background';
import { dashboardHandlers, guardDashboardWindow, registerDashboardScheme, startDashboards } from './dashboard';
import { fileHandlers } from './files';
import { appUserModelId, isTestInstance } from './identity';
import { forwardHandlers, registerApi, sendEvent } from './ipc';
import { HIDDEN_ARG, setStartAtLogin, startsHidden } from './login';
import { openSignInUrl } from './open-url';
import { createOrchestrator } from './orchestrator';
import { createMainWindow } from './window';

let mainWindow: BrowserWindow | null = null;
let background: Background | null = null;
/** Set by the first quit request. Closing the window then quits instead of going to the tray. */
let quitting = false;

// Windows ties notifications to the installed Start-menu shortcut through this id (electron-builder's appId). A
// development run keeps Electron's own, and a done-check instance (DASHAGENT_TEST_INSTANCE=1) takes an id no shortcut
// carries, so a toast clicked after either exits can't launch the installed app on the user's real data (M6b).
const modelId = appUserModelId({ platform: process.platform, packaged: app.isPackaged, test: isTestInstance() });
if (modelId) app.setAppUserModelId(modelId);

// Development only: DASHAGENT_THEME=light|dark overrides the OS theme, to check both themes.
const devTheme = process.env['DASHAGENT_THEME'];
if (!app.isPackaged && (devTheme === 'light' || devTheme === 'dark')) {
  nativeTheme.themeSource = devTheme;
}

// For checks against a fresh profile: DASHAGENT_USER_DATA points the app at an empty data folder.
const userData = process.env['DASHAGENT_USER_DATA'];
if (userData) app.setPath('userData', userData);

// Pipeline dashboards load from the dashboard: scheme (M5). Schemes must be registered before the app is ready.
registerDashboardScheme();

// Main's own listeners (the tray, notifications) hear every event; the window gets them only while it exists.
const orchestrator = createOrchestrator(
  (status) => {
    background?.onStatus(status);
    sendEvent(mainWindow, { name: 'orchestrator.status', payload: status });
  },
  (event) => {
    background?.onEvent(event);
    if (event.name === 'mcp.openUrl') openSignInUrl(event.payload.url);
    sendEvent(mainWindow, event);
  },
);

/** Opens the window, or brings it to the front. With a pipeline, the window opens on it (`#pipeline=<id>`). */
function showMainWindow(pipelineId?: PipelineId): void {
  const hash = pipelineId ? `pipeline=${pipelineId}` : undefined;
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    // Only the fragment changes, so the page isn't reloaded. A page that hasn't loaded yet has no URL to change.
    const current = mainWindow.webContents.getURL();
    if (hash && current) {
      const url = new URL(current);
      url.hash = hash;
      void mainWindow.webContents.loadURL(url.toString()).catch(() => {});
    }
    return;
  }
  const window = createMainWindow(hash);
  mainWindow = window;
  guardDashboardWindow(window);
  window.webContents.on('before-input-event', (event, input) => {
    if (!isQuitKey(input)) return;
    event.preventDefault();
    app.quit();
  });
  window.on('closed', () => {
    if (mainWindow === window) mainWindow = null;
  });
}

/** Ctrl+Q (Cmd+Q on macOS) quits. Electron's default menu has no quit shortcut on Windows. */
function isQuitKey(input: Input): boolean {
  const modifier = process.platform === 'darwin' ? input.meta && !input.control : input.control && !input.meta;
  return input.type === 'keyDown' && modifier && !input.alt && !input.shift && input.key.toLowerCase() === 'q';
}

const isWindowActive = () =>
  !!mainWindow &&
  !mainWindow.isDestroyed() &&
  mainWindow.isVisible() &&
  !mainWindow.isMinimized() &&
  mainWindow.isFocused();

const isTrusted = (sender: WebContents) => sender === mainWindow?.webContents;

// One instance only: a second launch opens the first one's window instead of starting a second orchestrator. A second
// launch with --hidden (start at login while it already runs) changes nothing.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  const settings = createSettingsStore(app.getPath('userData'));

  app.on('second-instance', (_event, argv) => {
    if (!argv.includes(HIDDEN_ARG)) showMainWindow();
  });

  void app.whenReady().then(() => {
    background = createBackground({
      request: orchestrator.request,
      isWindowActive,
      showWindow: showMainWindow,
      quit: () => app.quit(),
    });
    startDashboards((method, params) => orchestrator.request(method, params as never));
    registerApi(
      {
        'orchestrator.status': () => orchestrator.getStatus(),
        'orchestrator.restart': () => orchestrator.restart(),
        'app.settings': () => ({ startAtLogin: settings.get().startAtLogin }),
        // The only path that changes start at login: the user's own switch, or a chat turn they typed.
        'app.setSettings': async ({ startAtLogin }) => {
          if (startAtLogin !== undefined) {
            await setStartAtLogin(startAtLogin);
            settings.update({ startAtLogin });
          }
          return { startAtLogin: settings.get().startAtLogin };
        },
        'app.quit': () => {
          app.quit();
          return {};
        },
        ...fileHandlers(() => mainWindow),
        ...dashboardHandlers(),
        ...forwardHandlers((method, params) => orchestrator.request(method, params as never)),
      },
      isTrusted,
    );
    if (!startsHidden(process.argv)) showMainWindow();
    void orchestrator.start();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) showMainWindow();
    });
  });

  // Closing the window keeps Dashagent in the tray on every platform (M6), with the orchestrator running. The listener
  // must stay: with none, Electron quits. The first close says so once.
  app.on('window-all-closed', () => {
    if (quitting || settings.get().trayNoticeShown) return;
    background?.showTrayNotice();
    try {
      settings.update({ trayNoticeShown: true });
    } catch (error) {
      console.warn(`[main] Saving app settings failed: ${(error as Error).message}`);
    }
  });

  // Quit comes from the tray menu, Ctrl+Q or the UI. It waits for the orchestrator to stop, so it never outlives the app.
  let orchestratorStopped = false;
  app.on('before-quit', (event) => {
    if (orchestratorStopped) return;
    event.preventDefault();
    if (quitting) return;
    quitting = true;
    background?.dispose();
    void orchestrator.stop().finally(() => {
      orchestratorStopped = true;
      app.quit();
    });
  });
}
