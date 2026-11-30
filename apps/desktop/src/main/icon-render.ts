import { statSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { SuiteIconImage, SuiteId } from '@dashagent/types';
import { BrowserWindow, nativeImage, type NativeImage } from 'electron';
import { dibEntry, encodeIcns, encodeIco, ICO_SIZES, iconColour, iconLetter, letterIconPage } from './suite-icon';

/** A suite ships its own icon as `icon.png` at its folder's root (M6e). Bigger files are ignored. */
const ICON_FILE = 'icon.png';
const MAX_ICON_BYTES = 1024 * 1024;
const PAINT_TIMEOUT_MS = 3_000;

export interface SuiteIconSource {
  id: SuiteId;
  name: string;
  folder: string;
}

/** The icon files drawn for one suite, in main's own data folder. */
export interface SuiteIconFiles {
  png: string;
  ico: string;
  icns: string;
  /** What it was drawn from (`iconSource`). */
  source: string;
}

function ownIcon(folder: string): { path: string; size: number; mtimeMs: number } | null {
  const path = join(folder, ICON_FILE);
  try {
    const info = statSync(path);
    return info.isFile() && info.size > 0 && info.size <= MAX_ICON_BYTES ? { path, size: info.size, mtimeMs: Math.round(info.mtimeMs) } : null;
  } catch {
    return null;
  }
}

/** What a suite's icon is drawn from: its `icon.png` (by size and time), else its letter and colour. A change redraws it. */
export function iconSource(suite: SuiteIconSource): string {
  const own = ownIcon(suite.folder);
  return own ? `file:${own.size}:${own.mtimeMs}` : `letter:${iconLetter(suite.name)}:${iconColour(suite.id)}`;
}

/** The suite's `icon.png`, cropped to a centred square at 256 px. Null when it's missing, too big or doesn't decode. */
function loadOwnIcon(folder: string): NativeImage | null {
  const own = ownIcon(folder);
  if (!own) return null;
  const image = nativeImage.createFromPath(own.path);
  if (image.isEmpty()) return null;
  const { width, height } = image.getSize();
  const side = Math.min(width, height);
  const square = width === height ? image : image.crop({ x: Math.floor((width - side) / 2), y: Math.floor((height - side) / 2), width: side, height: side });
  return side === 256 ? square : square.resize({ width: 256, height: 256, quality: 'best' });
}

/** The pixel size of the images the AI Suites list shows at 24px: enough for a 250% display. */
const LIST_ICON_SIZE = 64;

/**
 * The suites' own icons for the AI Suites list, as small PNG data URLs. Suites without one are left out: the list
 * draws their initial itself. Each image is read again only when its file changes.
 */
export function createIconImages() {
  const known = new Map<SuiteId, { source: string; image: string | null }>();
  return (suites: readonly SuiteIconSource[]): SuiteIconImage[] =>
    suites.flatMap((suite) => {
      const source = iconSource(suite);
      let entry = known.get(suite.id);
      if (entry?.source !== source) {
        const own = source.startsWith('file:') ? loadOwnIcon(suite.folder) : null;
        const image = own && `data:image/png;base64,${own.resize({ width: LIST_ICON_SIZE, height: LIST_ICON_SIZE, quality: 'best' }).toPNG().toString('base64')}`;
        entry = { source, image };
        known.set(suite.id, entry);
      }
      return entry.image ? [{ suiteId: suite.id, image: entry.image }] : [];
    });
}

/**
 * Draws the letter icon in a hidden offscreen window. Its first `paint` is the picture: `capturePage()` never resolved
 * on an offscreen window in the M6e spike.
 */
async function drawLetterIcon(suite: SuiteIconSource): Promise<NativeImage> {
  const window = new BrowserWindow({
    show: false,
    width: 256,
    height: 256,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false },
  });
  try {
    const painted = new Promise<NativeImage>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('The icon was not drawn in time.')), PAINT_TIMEOUT_MS);
      window.webContents.on('paint', (_event, _dirty, image) => {
        if (image.isEmpty() || image.getSize().width < 256) return;
        clearTimeout(timer);
        resolve(image);
      });
    });
    const page = letterIconPage(iconLetter(suite.name), iconColour(suite.id));
    await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page)}`);
    return await painted;
  } finally {
    window.destroy();
  }
}

/** Draws a suite's icon and writes it as PNG (Linux, windows), ICO (Windows) and ICNS (macOS) in `dir`. */
export async function renderSuiteIcon(suite: SuiteIconSource, dir: string): Promise<SuiteIconFiles> {
  const source = iconSource(suite);
  const drawn = loadOwnIcon(suite.folder) ?? (await drawLetterIcon(suite));
  // An offscreen window on a scaled display may paint more pixels than asked for.
  const big = drawn.getSize().width === 256 ? drawn : drawn.resize({ width: 256, height: 256, quality: 'best' });
  const at = (size: number) => (size === 256 ? big : big.resize({ width: size, height: size, quality: 'best' }));
  const ico = encodeIco(ICO_SIZES.map((size) => ({ size, data: size === 256 ? at(256).toPNG() : dibEntry(at(size).toBitmap(), size) })));
  const icns = encodeIcns([128, 256].map((size) => ({ size, data: at(size).toPNG() })));

  await mkdir(dir, { recursive: true });
  const files = { png: join(dir, `${suite.id}.png`), ico: join(dir, `${suite.id}.ico`), icns: join(dir, `${suite.id}.icns`) };
  await Promise.all([writeFile(files.png, big.toPNG()), writeFile(files.ico, ico), writeFile(files.icns, icns)]);
  return { ...files, source };
}
