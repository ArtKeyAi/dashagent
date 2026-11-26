import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { hostMatches } from '@dashagent/dashboard/check';
import { DASHBOARD_FILE_LIMIT, type Params, type Result, type DashboardSdk } from '@dashagent/types';

/**
 * `net.fetch` (M5): an HTTP request made by the orchestrator for a dashboard. It puts the pipeline's keys into the
 * headers the dashboard names, so key values never enter the frame, and it takes them out of anything that comes back.
 */

type FetchParams = Params<DashboardSdk, 'net.fetch'>;
type FetchResult = Result<DashboardSdk, 'net.fetch'>;

export const NET_TIMEOUT_MS = 30_000;
const MAX_REDIRECTS = 5;

/** Addresses on this computer or its network (spike risk 2): loopback, private, link-local, CGNAT, unique-local. */
const LOCAL = new BlockList();
for (const [address, prefix] of [['0.0.0.0', 8], ['127.0.0.0', 8], ['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['169.254.0.0', 16], ['100.64.0.0', 10]] as const) {
  LOCAL.addSubnet(address, prefix, 'ipv4');
}
LOCAL.addAddress('::', 'ipv6');
LOCAL.addAddress('::1', 'ipv6');
LOCAL.addSubnet('fe80::', 10, 'ipv6');
LOCAL.addSubnet('fc00::', 7, 'ipv6');

/** True for an address on this computer or the local network. `BlockList` also matches IPv4-mapped IPv6 forms. */
export function isLocalAddress(address: string): boolean {
  const family = isIP(address);
  return family === 4 ? LOCAL.check(address, 'ipv4') : family === 6 ? LOCAL.check(address, 'ipv6') : false;
}

/**
 * Why the app won't fetch this URL: a host that is, or resolves to, a local address, unless the pipeline declares it
 * under `domains:`. Checked before the request and at every redirect.
 */
export async function localProblem(url: URL, domains: readonly string[]): Promise<string | null> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return `Only http and https URLs can be fetched, not ${url.protocol}`;
  if (domains.some((domain) => hostMatches(domain, url))) return null;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  let addresses: string[];
  try {
    addresses = isIP(host) ? [host] : (await lookup(host, { all: true, verbatim: true })).map((entry) => entry.address);
  } catch (error) {
    return `Couldn't find ${url.hostname} (${(error as NodeJS.ErrnoException).code ?? 'DNS error'}).`;
  }
  if (addresses.some(isLocalAddress)) {
    return `${url.host} is on this computer or its local network. Declare it under domains: in pipeline.yaml to let the dashboard reach it.`;
  }
  return null;
}

/** Every key value in `text` replaced by the key's name. Short values (under 4 characters) are left: they'd match anything. */
function redact(text: string, keys: Record<string, string>): string {
  let out = text;
  for (const [name, value] of Object.entries(keys)) if (value.length >= 4) out = out.split(value).join(`[${name}]`);
  return out;
}

/**
 * Makes the request. `keys` holds the values of the keys the call names (checked as declared, and not reserved, by
 * `checkCall`). Key headers go only to `keyDomains`, the declared domains the user has confirmed (M5b D10): checked
 * here again, so a slip in the call check still sends no key. With keys in the headers, redirects aren't followed:
 * the dashboard gets the 3xx, so a key never goes to another host.
 */
export async function netFetch(params: FetchParams, keys: Record<string, string>, domains: readonly string[], keyDomains: readonly string[]): Promise<FetchResult> {
  if ((params.keyHeaders?.length ?? 0) > 0 && !keyDomains.some((domain) => hostMatches(domain, new URL(params.url)))) {
    throw new Error(`${new URL(params.url).host} isn't a confirmed domain, so no key is sent to it.`);
  }
  const headers = new Headers(params.headers ?? {});
  for (const { header, key, format } of params.keyHeaders ?? []) {
    const value = keys[key];
    if (value === undefined) throw new Error(`The key ${key} isn't set up.`);
    // A function, so `$` in a key isn't read as a replacement pattern.
    headers.set(header, (format ?? '{key}').replaceAll('{key}', () => value));
  }
  const timeoutMs = params.timeoutMs ?? NET_TIMEOUT_MS;
  const signal = AbortSignal.timeout(timeoutMs);
  const withKeys = (params.keyHeaders?.length ?? 0) > 0;
  let url = new URL(params.url);
  let method = params.method ?? 'GET';
  let body = params.body;
  let response: Response;
  // Redirects are followed here, one at a time, so each new host is checked like the first.
  for (let hop = 0; ; hop++) {
    const problem = await localProblem(url, domains);
    if (problem) throw new Error(problem);
    try {
      response = await fetch(url, { method, headers, ...(body !== undefined ? { body } : {}), redirect: 'manual', signal });
    } catch (error) {
      throw new Error(failure(error, timeoutMs, keys));
    }
    const location = response.headers.get('location');
    // With keys in the headers, the dashboard gets the 3xx: a key never follows a redirect to another host.
    if (withKeys || !location || ![301, 302, 303, 307, 308].includes(response.status)) break;
    if (hop >= MAX_REDIRECTS) throw new Error(`Too many redirects (more than ${MAX_REDIRECTS}).`);
    await response.body?.cancel().catch(() => {});
    url = new URL(location, url);
    if (response.status === 303 || ((response.status === 301 || response.status === 302) && method === 'POST')) {
      method = 'GET';
      body = undefined;
    }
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
