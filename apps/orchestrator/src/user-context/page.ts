import { htmlToText } from './html';

/**
 * Fetches a web page for the context (M6c): http(s) only, redirects followed, at most `PAGE_LIMIT` bytes and
 * `PAGE_TIMEOUT_MS`. HTML becomes readable text; plain text and Markdown are kept as they are; anything else is refused.
 * Pages are fetched only when added and when the user clicks Refresh.
 */

export const PAGE_LIMIT = 3 * 1024 * 1024;
export const PAGE_TIMEOUT_MS = 20_000;

export interface FetchedPage {
  /** The page's title, or its address when it has none. */
  title: string;
  /** The stored text (Markdown). */
  text: string;
}

export type Fetch = typeof fetch;

/** Throws with a plain reason when the address isn't an http(s) URL. */
export function checkPageUrl(url: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`"${url}" isn't a web address.`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('Only http and https pages can be added.');
  return parsed;
}

/** The body, read up to the limit: past it, the read stops and the page is refused. */
async function readCapped(response: Response, limit: number): Promise<Uint8Array> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > limit) throw new Error(tooBig(limit));
  if (!response.body) return new Uint8Array(await response.arrayBuffer());
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => {});
      throw new Error(tooBig(limit));
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

const tooBig = (limit: number) => `The page is over ${Math.round(limit / 1024 / 1024)} MB, the most a context page can be.`;

function decode(bytes: Uint8Array, charset: string | undefined): string {
  try {
    return new TextDecoder(charset ?? 'utf-8').decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

export async function fetchPage(url: string, options: { fetch?: Fetch; timeoutMs?: number; limit?: number } = {}): Promise<FetchedPage> {
  const address = checkPageUrl(url);
  const { fetch: get = fetch, timeoutMs = PAGE_TIMEOUT_MS, limit = PAGE_LIMIT } = options;
  let response: Response;
  try {
    response = await get(address, {
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { accept: 'text/html,application/xhtml+xml,text/plain,text/markdown;q=0.9,*/*;q=0.1', 'user-agent': 'Dashagent' },
    });
  } catch (error) {
    if ((error as Error).name === 'TimeoutError') throw new Error(`Couldn't fetch the page: it didn't answer within ${Math.round(timeoutMs / 1000)} seconds.`);
    // Node's fetch says only "fetch failed"; the reason (DNS, refused, TLS) is in its cause. The user gets plain words.
    throw new Error("Couldn't reach the page. Check the address and your internet connection, then try again.", { cause: error });
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new Error(`Couldn't fetch the page: it answered ${response.status}${response.statusText ? ` ${response.statusText}` : ''}.`);
  }
  const type = (response.headers.get('content-type') ?? '').toLowerCase();
  const mime = type.split(';')[0]!.trim();
  const charset = /charset=["']?([^;"'\s]+)/.exec(type)?.[1];
  const html = mime === 'text/html' || mime === 'application/xhtml+xml';
  const plain = mime === 'text/plain' || mime === 'text/markdown' || mime === 'text/x-markdown';
  if (!html && !plain && mime !== '') {
    await response.body?.cancel().catch(() => {});
    throw new Error(`The address gives ${mime}, not a web page or text. Download it and add it as a file instead.`);
  }
  const body = decode(await readCapped(response, limit), charset);
  // No content type: HTML when it looks like it, else text.
  if (html || (mime === '' && /^\s*</.test(body))) {
    const page = htmlToText(body);
    const title = page.title || address.hostname;
    return { title, text: `# ${title}\n\n${page.text}\n` };
  }
  return { title: address.pathname.split('/').filter(Boolean).at(-1) || address.hostname, text: body };
}
