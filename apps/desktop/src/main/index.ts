import { app, BrowserWindow, nativeTheme, type WebContents } from 'electron';
import { dashboardHandlers, guardDashboardWindow, registerDashboardScheme, startDashboards } from './dashboard';
import { fileHandlers } from './files';
import { forwardHandlers, registerApi, sendEvent } from './ipc';
import { createOrchestrator } from './orchestrator';
import { createMainWindow } from './window';

let mainWindow: BrowserWindow | null = null;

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

const orchestrator = createOrchestrator(
  (status) => sendEvent(mainWindow, { name: 'orchestrator.status', payload: status }),
  (event) => sendEvent(mainWindow, event),
);

function showMainWindow(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
    return;
  }
  mainWindow = createMainWindow();
  guardDashboardWindow(mainWindow);
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

const isTrusted = (sender: WebContents) => sender === mainWindow?.webContents;

// One instance only: a second launch focuses the first window instead of starting a second orchestrator.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showMainWindow);

  void app.whenReady().then(() => {
    startDashboards((method, params) => orchestrator.request(method, params as never));
    registerApi(
      {
        'orchestrator.status': () => orchestrator.getStatus(),
        'orchestrator.restart': () => orchestrator.restart(),
        // M6 task 9 replaces these with the tray, login item and settings store.
        'app.settings': () => ({ startAtLogin: false }),
        'app.setSettings': () => ({ startAtLogin: false }),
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
    showMainWindow();
    void orchestrator.start();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) showMainWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  // Quitting waits for the orchestrator to stop, so it never outlives the app.
  let orchestratorStopped = false;
  app.on('before-quit', (event) => {
    if (orchestratorStopped) return;
    event.preventDefault();
    void orchestrator.stop().finally(() => {
      orchestratorStopped = true;
      app.quit();
    });
  });
}
