import { join } from 'node:path';
import { app, BrowserWindow, nativeTheme } from 'electron';

/** Height of the integrated top bar. Must match the renderer's top bar (DESIGN.md). */
const TOP_BAR_HEIGHT = 44;

/** `bg-subtle` and `fg` from DESIGN.md, for the parts the OS draws. */
function chromeColors() {
  return nativeTheme.shouldUseDarkColors
    ? { background: '#0B0B0B', symbol: '#EDEDED' }
    : { background: '#F7F7F7', symbol: '#171717' };
}

/** `hash` opens the window on a place in the app, for example `suite=<id>` from the tray or a notification. */
export function createMainWindow(hash?: string): BrowserWindow {
  return createAppWindow({ ...(hash ? { hash } : {}) });
}

/**
 * M6e: a suite's own window, the same page with `?suite=<id>`: it shows only that suite. Its title is the suite's name
 * (set by main), so the page's own title never replaces it. It shows once its page is ready and `ready` settles.
 */
export function createSuiteWindow(suiteId: string, ready: Promise<unknown>): BrowserWindow {
  const window = createAppWindow({ query: { suite: suiteId }, ready });
  window.on('page-title-updated', (event) => event.preventDefault());
  return window;
}

function createAppWindow(place: { hash?: string; query?: Record<string, string>; ready?: Promise<unknown> }): BrowserWindow {
  const { hash, query } = place;
  const isMac = process.platform === 'darwin';
  const colors = chromeColors();

  const window = new BrowserWindow({
    title: 'Dashagent',
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 600,
    show: false,
    backgroundColor: colors.background,
    titleBarStyle: 'hidden',
    ...(isMac
      ? { trafficLightPosition: { x: 16, y: 16 } }
      : {
          titleBarOverlay: {
            color: colors.background,
            symbolColor: colors.symbol,
            height: TOP_BAR_HEIGHT,
          },
        }),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });

  const onThemeChange = () => {
    const next = chromeColors();
    window.setBackgroundColor(next.background);
    if (!isMac) {
      window.setTitleBarOverlay({ color: next.background, symbolColor: next.symbol, height: TOP_BAR_HEIGHT });
    }
  };
  nativeTheme.on('updated', onThemeChange);
  window.on('closed', () => nativeTheme.off('updated', onThemeChange));

  const painted = new Promise<void>((resolve) => window.once('ready-to-show', () => resolve()));
  void Promise.all([painted, place.ready]).then(() => {
    if (!window.isDestroyed()) window.show();
  });

  // The app is one page: never navigate it. Pop-ups (web links) are handled by guardDashboardWindow (main/dashboard.ts).
  window.webContents.on('will-navigate', (event) => event.preventDefault());

  const devServerUrl = process.env['ELECTRON_RENDERER_URL'];
  if (!app.isPackaged && devServerUrl) {
    const url = new URL(devServerUrl);
    if (hash) url.hash = hash;
    for (const [key, value] of Object.entries(query ?? {})) url.searchParams.set(key, value);
    void window.loadURL(url.toString());
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'), { ...(hash ? { hash } : {}), ...(query ? { query } : {}) });
  }

  return window;
}
