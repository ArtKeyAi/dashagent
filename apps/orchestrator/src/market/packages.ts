import { randomBytes } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { COPY_LIMITS, sha256File, verifyPackage, type TrustedKeys } from '@dashagent/importer';
import { MARKET_HTTP, type MarketIndex, type MarketInstalled, type MarketRelease, type MarketUpdate } from '@dashagent/types';
import { endpoint, TooBigError, type MarketClient } from './client';

/**
 * A package from the marketplace, checked before anything else reads it: signed by a key built into the app, and the
 * file's sha256 the one the signature covers with this slug and version. Then it goes to the import, as a `.dsuite`.
 */

/** Plain `major.minor.patch` versions (`MarketVersion`), compared as numbers. */
export function compareVersions(a: string, b: string): number {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let index = 0; index < 3; index++) {
    const diff = (left[index] ?? 0) - (right[index] ?? 0);
    if (diff !== 0) return Math.sign(diff);
  }
  return 0;
}

/** A suite page's newest release (the server lists them newest first; this doesn't rely on it). */
export function latestRelease(releases: readonly MarketRelease[]): MarketRelease {
  return [...releases].sort((a, b) => compareVersions(b.version, a.version))[0]!;
}

/** The installed suites the index lists at a higher version. Compared here, so the server never learns what's installed. */
export function newerVersions(installed: readonly MarketInstalled[], index: MarketIndex): MarketUpdate[] {
  return installed.flatMap((suite) => {
    const listed = index.suites[suite.slug];
    return listed && compareVersions(listed.version, suite.version) > 0 ? [{ ...suite, latest: listed.version }] : [];
  });
}

/**
 * Downloads a release into `dir` and checks it. Returns the file; throws with a plain reason (and leaves no file) when
 * the key isn't trusted, the file is too big, its hash differs or the signature doesn't verify.
 */
export async function downloadPackage(
  client: MarketClient,
  options: { slug: string; release: MarketRelease; reason: 'install' | 'update'; dir: string; trusted: TrustedKeys },
): Promise<string> {
  const { slug, release, trusted } = options;
  const nothing = `so nothing was ${options.reason === 'install' ? 'installed' : 'updated'}`;
  if (!trusted[release.signature.keyId]) throw new Error(`This package is signed by a key this app doesn't trust, ${nothing}.`);
  if (release.bytes > COPY_LIMITS.maxBytes) throw new Error(`This package is over 200 MB, ${nothing}.`);
  mkdirSync(options.dir, { recursive: true });
  const file = join(options.dir, `${randomBytes(8).toString('hex')}.dsuite`);
  const to = endpoint(MARKET_HTTP.package, { slug, version: release.version }, { reason: options.reason });
  await client.download(to, file, release.bytes, { timeoutMs: 10 * 60_000 }).catch((error: unknown) => {
    throw error instanceof TooBigError ? new Error(`This package doesn't match its listing (it's bigger), ${nothing}.`) : error;
  });
  try {
    const sha256 = await sha256File(file);
    if (sha256 !== release.sha256) throw new Error(`This package doesn't match its listing (its hash differs), ${nothing}.`);
    if (!verifyPackage({ slug, version: release.version, sha256 }, release.signature, trusted)) throw new Error(`This package's signature doesn't check, ${nothing}.`);
    return file;
  } catch (error) {
    rmSync(file, { force: true });
    throw error;
  }
}
