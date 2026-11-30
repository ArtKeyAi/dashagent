import { app, Menu, type MenuItemConstructorOptions } from 'electron';

/**
 * Replaces Electron's default menu, which reloads the page (Ctrl+R) and opens Developer Tools (Ctrl+Shift+I) in every
 * build: a reload throws away whatever is on screen. A packaged build has neither; a development run keeps both, in
 * View. macOS keeps its standard menus: the app menu (About, Hide, Quit), Edit (copy and paste need it there) and
 * Window. Windows and Linux have no menu at all: the window shows no menu bar, and Chromium handles the edit shortcuts
 * itself there. Ctrl+Q quits from every window (`windows.ts`).
 */
export function setAppMenu(): void {
  const develop: MenuItemConstructorOptions[] = app.isPackaged ? [] : [{ role: 'viewMenu' }];
  if (process.platform !== 'darwin') {
    Menu.setApplicationMenu(develop.length ? Menu.buildFromTemplate(develop) : null);
    return;
  }
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: 'appMenu' },
      { role: 'editMenu' },
      ...develop,
      { role: 'windowMenu', submenu: [{ role: 'minimize' }, { role: 'zoom' }, { type: 'separator' }, { role: 'close' }, { role: 'front' }] },
    ]),
  );
}
