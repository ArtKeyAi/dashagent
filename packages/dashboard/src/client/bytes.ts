/**
 * Bytes on the wire (2026-12-03): the SDK's calls are JSON-safe, so a binary `writeFile` or `exportFile` sends its
 * bytes as base64, and a binary `readFile` gets them back the same way.
 */

/** Base64 of a `Uint8Array` (or any typed array's bytes) or an `ArrayBuffer`. */
export function toBase64(data: ArrayBuffer | ArrayBufferView): string {
  const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  let binary = '';
  // In slices: one String.fromCharCode call with millions of arguments overflows the stack.
  for (let start = 0; start < bytes.length; start += 0x8000) binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  return btoa(binary);
}

/** The bytes base64 stands for. */
export function fromBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}
