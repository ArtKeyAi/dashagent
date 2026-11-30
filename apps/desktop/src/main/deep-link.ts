import { MarketSlug } from '@dashagent/types';

/**
 * M8: `dashagent://suite/<slug>` links from the website open that suite's marketplace page in the app. That's all a
 * link can do: it never installs anything, and anything else is ignored.
 */
export const DEEP_LINK_SCHEME = 'dashagent';

const MAX_LENGTH = 200;

/** The slug a link names, or null when it isn't exactly `dashagent://suite/<slug>` (an optional trailing slash). */
export function parseDeepLink(link: string): MarketSlug | null {
  if (link.length > MAX_LENGTH) return null;
  // Matched on the raw text, not a parsed URL, which would resolve `..` and lower-case the host.
  const match = /^dashagent:\/\/suite\/([^/?#]+)\/?$/i.exec(link);
  const parsed = MarketSlug.safeParse(match?.[1]);
  return parsed.success ? parsed.data : null;
}

/**
 * The link a launch carries (Windows and Linux pass it as an argument, to a cold start and to `second-instance`).
 * Chromium may reorder arguments and add its own, so the whole argv is searched.
 */
export function deepLinkFromArgv(argv: readonly string[]): MarketSlug | null {
  const link = argv.find((arg) => arg.toLowerCase().startsWith(`${DEEP_LINK_SCHEME}:`));
  return link === undefined ? null : parseDeepLink(link);
}
