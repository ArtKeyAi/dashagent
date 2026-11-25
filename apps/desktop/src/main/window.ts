import { join } from 'node:path';
import { app, BrowserWindow, nativeTheme, shell } from 'electron';

/** Height of the integrated top bar. Must match the renderer's top bar (DESIGN.md). */
const TOP_BAR_HEIGHT = 44;

/** `bg-subtle` and `fg` from DESIGN.md, for the parts the OS draws. */
function chromeColors() {
  return nativeTheme.shouldUseDarkColors
    ? { background: '#0B0B0B', symbol: '#EDEDED' }
    : { background: '#F7F7F7', symbol: '#171717' };
}

export function createMainWindow(): BrowserWindow {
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

  window.once('ready-to-show', () => window.show());

  // The app is one page: never navigate it, and open web links in the user's browser.
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });

  const devServerUrl = process.env['ELECTRON_RENDERER_URL'];
  if (!app.isPackaged && devServerUrl) {
    void window.loadURL(devServerUrl);
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'));
  }

  return window;
}
