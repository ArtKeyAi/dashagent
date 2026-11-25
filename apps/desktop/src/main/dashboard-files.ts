import { createReadStream, statSync } from 'node:fs';
import { extname } from 'node:path';
import { Readable } from 'node:stream';

/**
 * A file from a pipeline folder as a `dashboard:` response, for previews: images, video (with Range, so seeking reads
 * only what it needs), audio, PDF and text. Only data types are sent: anything that could run as code goes out as
 * plain text or bytes (the frame's CSP is what keeps scripts to `_app/`; this is a second layer).
 */

const types: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.pdf': 'application/pdf',
  '.json': 'application/json; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
};

/** A preview's type from its extension. Code and markup (js, html, css…) come back as plain text. */
export function contentTypeFor(path: string): string {
  const ext = extname(path).toLowerCase();
  if (types[ext]) return types[ext];
  return /^\.(m?js|cjs|ts|tsx|jsx|html?|xhtml|css|xml|yaml|yml|toml|py|ps1|sh|cmd|bat)$/.test(ext)
    ? 'text/plain; charset=utf-8'
    : 'application/octet-stream';
}

/**
 * Streams the file, honouring one `bytes=start-end` range (a suffix `bytes=-n` too). An end past the file is clipped;
 * a start past it is 416. Anything else gets the whole file.
 */
export function fileResponse(path: string, range: string | null, headers: Record<string, string>): Response {
  const size = statSync(path).size;
  const base = { ...headers, 'Content-Type': contentTypeFor(path), 'Accept-Ranges': 'bytes' };
  const match = range ? /^bytes=(\d*)-(\d*)$/.exec(range.trim()) : null;

  if (match && (match[1] || match[2])) {
    let start: number;
    let end: number;
    if (match[1]) {
      start = Number(match[1]);
      end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
    } else {
      start = Math.max(0, size - Number(match[2]));
      end = size - 1;
    }
    if (start >= size || start > end) {
      return new Response(null, { status: 416, headers: { ...base, 'Content-Range': `bytes */${size}` } });
    }
    return new Response(stream(path, start, end), {
      status: 206,
      headers: { ...base, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1) },
    });
  }

  return new Response(size === 0 ? null : stream(path, 0, size - 1), { status: 200, headers: { ...base, 'Content-Length': String(size) } });
}

function stream(path: string, start: number, end: number): ReadableStream<Uint8Array> {
  return Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream<Uint8Array>;
}
