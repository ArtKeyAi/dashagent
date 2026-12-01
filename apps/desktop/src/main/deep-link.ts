import { MarketSlug } from '@dashagent/types';

/**
 * `dashagent://` links. M8: `dashagent://suite/<slug>` (from the website) opens that suite's marketplace page. M8b:
 * `dashagent://dev?folder=<encoded absolute path>` (from `dashagent open`) asks the user whether to open that folder
 * in developer mode. A link only ever shows something or asks: it never installs, imports or watches by itself, and
 * anything else is ignored.
 */
export const DEEP_LINK_SCHEME = 'dashagent';

/** Long enough for an encoded Windows path (each `\` is `%5C`). */
const MAX_LENGTH = 2000;
const MAX_FOLDER = 1024;

export type DeepLink = { kind: 'market'; slug: MarketSlug } | { kind: 'dev'; folder: string };

/**
 * An absolute folder on this computer: a drive path (`C:\…` or `C:/…`) or a POSIX one. Never a network share
 * (`\\server\…`, `//server/…`, which Windows would reach out to), a relative path, `..`, or a control character.
 */
function devFolder(folder: string): boolean {
  if (folder.length === 0 || folder.length > MAX_FOLDER || /[\u0000-\u001f]/.test(folder)) return false;
  if (/^[\\/]{2}/.test(folder)) return false;
  if (folder.split(/[\\/]/).includes('..')) return false;
  return /^[A-Za-z]:[\\/]/.test(folder) || folder.startsWith('/');
}

/**
 * What a link asks for, or null unless it is exactly `dashagent://suite/<slug>` (an optional trailing slash) or
 * `dashagent://dev?folder=<path>` (an optional `/` before `?`; the path percent-encoded, `+` for a space).
 */
export function parseDeepLink(link: string): DeepLink | null {
  if (link.length > MAX_LENGTH) return null;
  // Matched on the raw text, not a parsed URL, which would resolve `..` and lower-case the host.
  const market = /^dashagent:\/\/suite\/([^/?#]+)\/?$/i.exec(link);
  if (market) {
    const parsed = MarketSlug.safeParse(market[1]);
    return parsed.success ? { kind: 'market', slug: parsed.data } : null;
  }
  const dev = /^dashagent:\/\/dev\/?\?folder=([^&#]+)$/i.exec(link);
  if (!dev) return null;
  let folder: string;
  try {
    folder = decodeURIComponent(dev[1]!.replaceAll('+', ' '));
  } catch {
    return null;
  }
  return devFolder(folder) ? { kind: 'dev', folder } : null;
}

/**
 * The link a launch carries (Windows and Linux pass it as an argument, to a cold start and to `second-instance`).
 * Chromium may reorder arguments and add its own, so the whole argv is searched.
 */
export function deepLinkFromArgv(argv: readonly string[]): DeepLink | null {
  const link = argv.find((arg) => arg.toLowerCase().startsWith(`${DEEP_LINK_SCHEME}:`));
  return link === undefined ? null : parseDeepLink(link);
}
