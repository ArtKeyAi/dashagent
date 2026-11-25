import { app, BrowserWindow, nativeTheme, type WebContents } from 'electron';
import { registerApi, sendEvent } from './ipc';
import { createOrchestrator } from './orchestrator';
import { createMainWindow } from './window';

let mainWindow: BrowserWindow | null = null;

// Development only: DASHAGENT_THEME=light|dark overrides the OS theme, to check both themes.
const devTheme = process.env['DASHAGENT_THEME'];
if (!app.isPackaged && (devTheme === 'light' || devTheme === 'dark')) {
  nativeTheme.themeSource = devTheme;
}

const orchestrator = createOrchestrator((status) => {
  sendEvent(mainWindow, { name: 'orchestrator.status', payload: status });
});

function showMainWindow(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
    return;
  }
  mainWindow = createMainWindow();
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
    registerApi(
      {
        'orchestrator.status': () => orchestrator.getStatus(),
        'orchestrator.restart': () => orchestrator.restart(),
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
