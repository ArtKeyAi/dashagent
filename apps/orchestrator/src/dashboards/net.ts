import { DASHBOARD_FILE_LIMIT, type Params, type Result, type DashboardSdk } from '@dashagent/types';

/**
 * `net.fetch` (M5): an HTTP request made by the orchestrator for a dashboard. It puts the pipeline's keys into the
 * headers the dashboard names, so key values never enter the frame, and it takes them out of anything that comes back.
 */

type FetchParams = Params<DashboardSdk, 'net.fetch'>;
type FetchResult = Result<DashboardSdk, 'net.fetch'>;

export const NET_TIMEOUT_MS = 30_000;

/** Every key value in `text` replaced by the key's name. Short values (under 4 characters) are left: they'd match anything. */
function redact(text: string, keys: Record<string, string>): string {
  let out = text;
  for (const [name, value] of Object.entries(keys)) if (value.length >= 4) out = out.split(value).join(`[${name}]`);
  return out;
}

/**
 * Makes the request. `keys` holds the values of the keys the call names (checked as declared by `checkCall`). With
 * keys in the headers, redirects aren't followed: the dashboard gets the 3xx, so a key never goes to another host.
 */
export async function netFetch(params: FetchParams, keys: Record<string, string>): Promise<FetchResult> {
  const headers = new Headers(params.headers ?? {});
  for (const { header, key, format } of params.keyHeaders ?? []) {
    const value = keys[key];
    if (value === undefined) throw new Error(`The key ${key} isn't set up.`);
    // A function, so `$` in a key isn't read as a replacement pattern.
    headers.set(header, (format ?? '{key}').replaceAll('{key}', () => value));
  }
  const timeoutMs = params.timeoutMs ?? NET_TIMEOUT_MS;
  const signal = AbortSignal.timeout(timeoutMs);
  let response: Response;
  try {
    response = await fetch(params.url, {
      method: params.method ?? 'GET',
      headers,
      ...(params.body !== undefined ? { body: params.body } : {}),
      redirect: (params.keyHeaders?.length ?? 0) > 0 ? 'manual' : 'follow',
      signal,
    });
  } catch (error) {
    throw new Error(failure(error, timeoutMs, keys));
  }

  // The body, read until the limit; the rest is dropped. The timeout covers the read too.
  const chunks: Uint8Array[] = [];
  let size = 0;
  let truncated = false;
  const reader = response.body?.getReader();
  try {
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      const room = DASHBOARD_FILE_LIMIT - size;
      if (value.length > room) {
        chunks.push(value.subarray(0, room));
        size += room;
        truncated = true;
        await reader.cancel().catch(() => {});
        break;
      }
      chunks.push(value);
      size += value.length;
    }
  } catch (error) {
    throw new Error(failure(error, timeoutMs, keys));
  }

  const out: Record<string, string> = {};
  response.headers.forEach((value, name) => {
    out[name] = redact(value, keys);
  });
  return { status: response.status, headers: out, body: redact(Buffer.concat(chunks).toString('utf8'), keys), truncated };
}

function failure(error: unknown, timeoutMs: number, keys: Record<string, string>): string {
  const named = error as { name?: string; message?: string; cause?: { message?: string; code?: string } };
  if (named.name === 'TimeoutError' || named.name === 'AbortError') return `The request timed out after ${Math.round(timeoutMs / 1000)} s.`;
  const cause = named.cause?.code ?? named.cause?.message;
  return redact(`The request failed: ${named.message ?? String(error)}${cause ? ` (${cause})` : ''}`, keys);
}
