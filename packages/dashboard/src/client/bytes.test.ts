import { describe, expect, it } from 'vitest';
import { fromBase64, toBase64 } from './bytes';

describe('bytes on the wire', () => {
  it('round-trips every byte value, from a Uint8Array or an ArrayBuffer', () => {
    const bytes = new Uint8Array(70_000).map((_, index) => index % 256);
    expect(fromBase64(toBase64(bytes))).toEqual(bytes);
    expect(fromBase64(toBase64(bytes.buffer))).toEqual(bytes);
    expect(toBase64(bytes.subarray(1, 4))).toBe(Buffer.from([1, 2, 3]).toString('base64'));
  });
});
