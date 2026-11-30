import type { SuiteId } from '@dashagent/types';

/**
 * M6e: a suite's icon when it ships no `icon.png`: its initial on one of eight muted colours, picked from its id so a
 * rename keeps the colour. Besides the OS icon, only the AI Suites list's row icon shows it (the renderer imports this
 * module); the rest of the app stays neutral (DESIGN.md). None is purple. Each one
 * carries a white letter at 5:1 contrast or more. Plus the ICO and ICNS encoders the shortcuts need, since
 * `nativeImage` writes neither.
 */
export const ICON_COLOURS = ['#2F6F5E', '#3D5A80', '#8A5A2B', '#9B3D3D', '#5B6B2F', '#2E6A8A', '#6B5B3E', '#44474D'] as const;

/** The pixel sizes an icon is drawn at; the largest is the source the others are scaled from. */
export const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256] as const;

/** FNV-1a over the id: stable across runs and systems. */
export function iconColour(suiteId: SuiteId): string {
  let hash = 0x811c9dc5;
  for (const char of suiteId) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193) >>> 0;
  return ICON_COLOURS[hash % ICON_COLOURS.length]!;
}

/** The first letter or digit of the name, as one grapheme in capitals; else its first visible grapheme. */
export function iconLetter(name: string): string {
  const graphemes = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(name.trim())].map((part) => part.segment);
  const letter = graphemes.find((grapheme) => /^[\p{L}\p{N}]/u.test(grapheme)) ?? graphemes.find((grapheme) => /\S/u.test(grapheme));
  return letter ? letter.toLocaleUpperCase() : '?';
}

const escapeXml = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** A 256×256 page that draws the icon: a rounded square inset like the system's own icons, with the letter centred. */
export function letterIconPage(letter: string, colour: string): string {
  const font = "'Segoe UI Variable Display', 'Segoe UI', -apple-system, BlinkMacSystemFont, system-ui, Ubuntu, Cantarell, 'Noto Sans', sans-serif";
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">` +
    `<rect x="16" y="16" width="224" height="224" rx="52" fill="${escapeXml(colour)}"/>` +
    `<text x="128" y="128" dominant-baseline="central" text-anchor="middle" font-family="${escapeXml(font)}" font-weight="600" font-size="136" fill="#FFFFFF">${escapeXml(letter)}</text>` +
    `</svg>`;
  return `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:transparent;overflow:hidden}svg{display:block}</style></head><body>${svg}</body></html>`;
}

/** One ICO entry: PNG bytes, or a 32-bit DIB from `dibEntry`. */
export interface IcoEntry {
  size: number;
  data: Uint8Array;
}

/**
 * An ICO file. Windows reads PNG entries reliably only at 256 px, so the caller passes DIBs for the smaller sizes (the
 * M6e spike: a 16 px PNG entry decoded as noise).
 */
export function encodeIco(entries: readonly IcoEntry[]): Uint8Array {
  const headerBytes = 6 + 16 * entries.length;
  const out = new Uint8Array(headerBytes + entries.reduce((sum, entry) => sum + entry.data.length, 0));
  const view = new DataView(out.buffer);
  view.setUint16(2, 1, true);
  view.setUint16(4, entries.length, true);
  let offset = headerBytes;
  entries.forEach((entry, index) => {
    const at = 6 + 16 * index;
    view.setUint8(at, entry.size >= 256 ? 0 : entry.size);
    view.setUint8(at + 1, entry.size >= 256 ? 0 : entry.size);
    view.setUint16(at + 4, 1, true);
    view.setUint16(at + 6, 32, true);
    view.setUint32(at + 8, entry.data.length, true);
    view.setUint32(at + 12, offset, true);
    out.set(entry.data, offset);
    offset += entry.data.length;
  });
  return out;
}

/**
 * A 32-bit DIB icon entry from a square image's pixels as `nativeImage.toBitmap()` gives them: premultiplied BGRA, top
 * row first. ICO wants straight alpha, the bottom row first, and an AND mask (left empty: the alpha carries it).
 */
export function dibEntry(bgra: Uint8Array, size: number): Uint8Array {
  if (bgra.length !== size * size * 4) throw new Error(`Expected ${size * size * 4} bytes of pixels, got ${bgra.length}.`);
  const maskBytes = Math.ceil(size / 32) * 4 * size;
  const out = new Uint8Array(40 + size * size * 4 + maskBytes);
  const view = new DataView(out.buffer);
  view.setUint32(0, 40, true);
  view.setInt32(4, size, true);
  view.setInt32(8, size * 2, true);
  view.setUint16(12, 1, true);
  view.setUint16(14, 32, true);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const from = (y * size + x) * 4;
      const to = 40 + ((size - 1 - y) * size + x) * 4;
      const alpha = bgra[from + 3]!;
      for (let channel = 0; channel < 3; channel++) {
        out[to + channel] = alpha === 0 ? 0 : Math.min(255, Math.round((bgra[from + channel]! * 255) / alpha));
      }
      out[to + 3] = alpha;
    }
  }
  return out;
}

/** The ICNS types that hold PNG data, by pixel size. */
const ICNS_TYPES: Record<number, string> = { 128: 'ic07', 256: 'ic08', 512: 'ic09' };

/** A macOS ICNS file of PNG entries (128, 256 or 512 px). */
export function encodeIcns(entries: readonly IcoEntry[]): Uint8Array {
  const parts = entries.map((entry) => {
    const type = ICNS_TYPES[entry.size];
    if (!type) throw new Error(`ICNS has no PNG type for ${entry.size} px.`);
    return { type, data: entry.data };
  });
  const out = new Uint8Array(8 + parts.reduce((sum, part) => sum + 8 + part.data.length, 0));
  const view = new DataView(out.buffer);
  const tag = (at: number, text: string) => [...text].forEach((char, index) => view.setUint8(at + index, char.charCodeAt(0)));
  tag(0, 'icns');
  view.setUint32(4, out.length);
  let offset = 8;
  for (const part of parts) {
    tag(offset, part.type);
    view.setUint32(offset + 4, 8 + part.data.length);
    out.set(part.data, offset + 8);
    offset += 8 + part.data.length;
  }
  return out;
}
