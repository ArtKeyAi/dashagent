import { describe, expect, it } from 'vitest';
import { dibEntry, encodeIcns, encodeIco, iconColour, iconLetter, ICON_COLOURS, letterIconPage } from './suite-icon';

describe('the letter icon', () => {
  it('takes the first letter or digit, in capitals, as one grapheme', () => {
    expect(iconLetter('blog writer')).toBe('B');
    expect(iconLetter('  "quoted" name')).toBe('Q');
    expect(iconLetter('2026 plans')).toBe('2');
    expect(iconLetter('éclair')).toBe('É');
    expect(iconLetter('العربية')).toBe('ا');
    expect(iconLetter('🚀')).toBe('🚀');
    expect(iconLetter('   ')).toBe('?');
  });

  it('keeps a suite on one colour from the fixed set, and spreads suites across it', () => {
    expect(iconColour('abcd1234')).toBe(iconColour('abcd1234'));
    const colours = new Set(['abcd1234', 'blog0001', 'sale0002', 'zz99zz99', 'q1w2e3r4', 'aaaaaaaa', '00000000'].map(iconColour));
    for (const colour of colours) expect(ICON_COLOURS).toContain(colour);
    expect(colours.size).toBeGreaterThan(2);
  });

  it('escapes the letter into the page', () => {
    expect(letterIconPage('<', '#2F6F5E')).toContain('>&#60;</text>');
  });
});

describe('the icon files', () => {
  it('writes an ICO directory that points at each entry', () => {
    const small = dibEntry(new Uint8Array(16 * 16 * 4), 16);
    const big = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const ico = encodeIco([{ size: 16, data: small }, { size: 256, data: big }]);
    const view = new DataView(ico.buffer);
    expect([view.getUint16(0, true), view.getUint16(2, true), view.getUint16(4, true)]).toEqual([0, 1, 2]);
    expect([ico[6], ico[22]]).toEqual([16, 0]);
    const offset = view.getUint32(6 + 16 + 12, true);
    expect([...ico.slice(offset, offset + 4)]).toEqual([...big]);
    expect(view.getUint32(6 + 8, true)).toBe(small.length);
  });

  it('turns premultiplied top-down pixels into a straight-alpha, bottom-up DIB', () => {
    // 2×2: the top-left pixel is half-transparent red (premultiplied 128, alpha 128); the rest is clear.
    const pixels = new Uint8Array(2 * 2 * 4);
    pixels.set([0, 0, 128, 128], 0);
    const dib = dibEntry(pixels, 2);
    const view = new DataView(dib.buffer);
    expect([view.getInt32(4, true), view.getInt32(8, true), view.getUint16(14, true)]).toEqual([2, 4, 32]);
    // The top row is written last: the top-left pixel is the third of four.
    expect([...dib.slice(40 + 8, 40 + 12)]).toEqual([0, 0, 255, 128]);
    expect([...dib.slice(40, 40 + 4)]).toEqual([0, 0, 0, 0]);
    expect(dib.length).toBe(40 + 16 + 2 * 4);
  });

  it('writes an ICNS file of PNG entries', () => {
    const icns = encodeIcns([{ size: 256, data: new Uint8Array([1, 2, 3]) }]);
    const text = (from: number) => String.fromCharCode(...icns.slice(from, from + 4));
    expect([text(0), text(8)]).toEqual(['icns', 'ic08']);
    expect(new DataView(icns.buffer).getUint32(4)).toBe(icns.length);
    expect(() => encodeIcns([{ size: 16, data: new Uint8Array() }])).toThrow('no PNG type');
  });
});
