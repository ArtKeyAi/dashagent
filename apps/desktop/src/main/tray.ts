import type { AttentionItem } from '@dashagent/types';
import { app, Menu, nativeImage, Tray, type MenuItemConstructorOptions, type NativeImage } from 'electron';

export interface TrayState {
  /** What waits for you, oldest first. */
  waiting: readonly AttentionItem[];
  /** Null while unknown: the orchestrator is down or hasn't answered. */
  schedulesPaused: boolean | null;
}

export interface TrayActions {
  open: () => void;
  openItem: (item: AttentionItem) => void;
  setSchedulesPaused: (paused: boolean) => void;
  quit: () => void;
}

const waitingLabel = (count: number) => `${count.toLocaleString('en-US')} waiting for you`;

export function trayMenu(state: TrayState, actions: TrayActions): MenuItemConstructorOptions[] {
  const first = state.waiting[0];
  const paused = state.schedulesPaused;
  return [
    { label: 'Open Dashagent', click: actions.open },
    ...(first ? [{ label: waitingLabel(state.waiting.length), click: () => actions.openItem(first) }] : []),
    { type: 'separator' },
    paused
      ? { label: 'Resume schedules', click: () => actions.setSchedulesPaused(false) }
      : { label: 'Pause all schedules', enabled: paused === false, click: () => actions.setSchedulesPaused(true) },
    { type: 'separator' },
    { label: 'Quit Dashagent', click: actions.quit },
  ];
}

export function trayTooltip(state: TrayState): string {
  return state.waiting.length > 0 ? `Dashagent · ${waitingLabel(state.waiting.length)}` : 'Dashagent';
}

/** The tray icon and its menu, rebuilt on every change. Left click opens the window (Windows, Linux). */
export async function createAppTray(actions: TrayActions) {
  const tray = new Tray(await trayIcon());
  if (process.platform !== 'darwin') tray.on('click', actions.open);
  return {
    update(state: TrayState): void {
      tray.setContextMenu(Menu.buildFromTemplate(trayMenu(state, actions)));
      tray.setToolTip(trayTooltip(state));
    },
    destroy: () => tray.destroy(),
  };
}

export type AppTray = Awaited<ReturnType<typeof createAppTray>>;

/**
 * There's no icon asset yet. Windows uses the executable's own icon; macOS gets a drawn template image (the menu bar
 * colours it), and Linux the same mark in a grey that reads on light and dark panels.
 */
async function trayIcon(): Promise<NativeImage> {
  if (process.platform === 'win32') {
    const [small, normal] = await Promise.all([
      app.getFileIcon(process.execPath, { size: 'small' }).catch(() => null),
      app.getFileIcon(process.execPath, { size: 'normal' }).catch(() => null),
    ]);
    if (small && !small.isEmpty()) {
      const image = nativeImage.createEmpty();
      image.addRepresentation({ scaleFactor: 1, buffer: small.toPNG() });
      if (normal && !normal.isEmpty()) image.addRepresentation({ scaleFactor: 2, buffer: normal.toPNG() });
      return image;
    }
  }
  const template = process.platform === 'darwin';
  const grey = template ? 0 : 0x8f;
  const image = nativeImage.createFromBitmap(drawMark(16, grey), { width: 16, height: 16 });
  image.addRepresentation({ scaleFactor: 2, width: 32, height: 32, buffer: drawMark(32, grey) });
  if (template) image.setTemplateImage(true);
  return image;
}

/** A rounded square with a dot, as premultiplied BGRA pixels, 4×4 supersampled. Drawn on a 16-unit grid. */
function drawMark(size: number, grey: number): Buffer {
  const unit = size / 16;
  const pixels = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let hits = 0;
      for (let sy = 0; sy < 4; sy++) {
        for (let sx = 0; sx < 4; sx++) {
          if (inMark((x + (sx + 0.5) / 4) / unit - 8, (y + (sy + 0.5) / 4) / unit - 8)) hits++;
        }
      }
      const alpha = Math.round((hits / 16) * 255);
      const value = Math.round((grey * alpha) / 255);
      pixels.set([value, value, value, alpha], (y * size + x) * 4);
    }
  }
  return pixels;
}

/** `x` and `y` from the centre: a 1.5-unit outline of a 13-unit square with 3.5-unit corners, and a dot. */
function inMark(x: number, y: number): boolean {
  const qx = Math.abs(x) - 3;
  const qy = Math.abs(y) - 3;
  const box = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - 3.5;
  return (box <= 0 && box >= -1.5) || Math.hypot(x, y) <= 2.25;
}
