import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { dsuiteFiles, DsuiteError, listFiles, safeBytes, signPackage, skipReason, verifyPackage, type TrustedKeys } from '@dashagent/importer';
import { loadSuite, type Suite } from '@dashagent/suite';
import {
  MARKET_HTTP,
  MarketSlug,
  MarketSuiteDetail,
  MarketVersion,
  PublishListing,
  PublishResult,
  type PublishParams,
  type PublishPreview,
} from '@dashagent/types';
import type { ServiceContext } from '../context';
import { removeTree } from '../remove-tree';
import { exportSuite } from '../suites/export';
import { endpoint, MarketHttpError, type MarketClient } from './client';
import { imageType } from './media';
import { compareVersions, latestRelease } from './packages';
import { adminToken, readSetup, signingKey } from './setup';
import type { MarketStore } from './store';

/**
 * Publish (only the owner): always exports without data and without the suite's context (the export's own code),
 * refuses when a text file holds a secret (listing where; files are never changed), signs `{slug, version, sha256}` on
 * this machine and uploads the package, the listing and the screenshots to the admin API.
 */

const SCREENSHOT_BYTES = 2 * 1024 * 1024;
const IMAGE_NAME = /\.(png|jpe?g|webp)$/i;

export interface PublishDeps {
  context: ServiceContext;
  client: MarketClient;
  store: MarketStore;
  trusted: TrustedKeys;
  /** A folder for the package while it's made and sent. */
  workDir: string;
}

/** What publishing would send, and what stops it, in words. */
export async function publishPreview(deps: PublishDeps, suiteId: string): Promise<PublishPreview> {
  const { context, client, store, trusted } = deps;
  const { folder, name } = await context.call('suites.get', { suiteId });
  const problems: string[] = [];
  const setup = await readSetup(context.keychain, client.url, trusted);
  if (!setup.token) problems.push("Publishing isn't set up: add the admin token in Settings → Publishing.");
  if (!setup.signingKey) problems.push("Publishing isn't set up: make a signing key in Settings → Publishing.");
  else if (!setup.trusted) problems.push("This computer's signing key isn't one this app trusts, so installs of what it signs would be refused.");

  const loaded = await loadSuite(folder);
  const version = loaded.ok ? (loaded.suite.version ?? null) : null;
  const stored = store.published()[suiteId] ?? null;
  const slug = stored?.slug ?? slugFrom(name);
  let published: PublishPreview['published'] = null;
  try {
    const page = await client.json(endpoint(MARKET_HTTP.suite, { slug }), MarketSuiteDetail);
    published = { slug, version: latestRelease(page.releases).version, listing: stored?.listing ?? {} };
  } catch (error) {
    if (!(error instanceof MarketHttpError && error.status === 404)) problems.push((error as Error).message);
  }

  let files = 0;
  let bytes = 0;
  if (!loaded.ok) {
    problems.push(`The suite doesn't load: ${loaded.problems.map((problem) => `${problem.file}: ${problem.message}`).join(' ')}`);
  } else {
    if (version === null) problems.push('suite.yaml has no version. Add one, like version: 1.0.0.');
    else if (!MarketVersion.safeParse(version).success) problems.push(`suite.yaml's version ${version} isn't like 1.2.0.`);
    else if (published && compareVersions(version, published.version) <= 0) problems.push(`Version ${version} isn't higher than the listed ${published.version}. Raise version: in suite.yaml.`);
    try {
      const found = await packageFiles(folder, loaded.suite);
      files = found.paths.length;
      bytes = found.bytes;
      if (found.secrets.length > 0) problems.push(secretsProblem(found.secrets));
    } catch (error) {
      if (!(error instanceof DsuiteError)) throw error;
      problems.push(error.message);
    }
  }
  return {
    suiteId,
    name,
    version,
    published,
    slugSuggestion: slug,
    files,
    bytes,
    images: (await screenshotCandidates(folder)).slice(0, 200),
    problems,
  };
}

export async function publishSuite(deps: PublishDeps, params: PublishParams): Promise<PublishResult> {
  const { context, client, store, trusted } = deps;
  const token = await adminToken(context.keychain);
  const key = await signingKey(context.keychain);
  if (!key) throw new Error("Publishing isn't set up: make a signing key in Settings → Publishing.");
  if (trusted[key.keyId] !== key.publicKey) throw new Error("This computer's signing key isn't one this app trusts, so installs of what it signs would be refused.");

  const { folder } = await context.call('suites.get', { suiteId: params.suiteId });
  const loaded = await loadSuite(folder);
  if (!loaded.ok) throw new Error(`The suite doesn't load: ${loaded.problems.map((problem) => `${problem.file}: ${problem.message}`).join(' ')}`);
  const version = MarketVersion.safeParse(loaded.suite.version);
  if (!version.success) throw new Error(loaded.suite.version ? `suite.yaml's version ${loaded.suite.version} isn't like 1.2.0.` : 'suite.yaml has no version. Add one, like version: 1.0.0.');
  const { secrets } = await packageFiles(folder, loaded.suite);
  if (secrets.length > 0) throw new Error(secretsProblem(secrets));
  const screenshots = params.screenshots.map((shot) => ({ ...readScreenshot(folder, shot.path), caption: shot.caption }));

  const listing = PublishListing.parse({
    slug: params.slug,
    publisher: params.publisher,
    category: params.category,
    tagline: params.tagline,
    description: params.description,
    changelog: params.changelog,
    captions: screenshots.map((shot) => shot.caption),
    credits: params.credits,
    sourceUrl: params.sourceUrl,
  });

  const work = join(deps.workDir, randomBytes(6).toString('hex'));
  mkdirSync(work, { recursive: true });
  try {
    // The user's own Export, always without data and without the suite's context: the files the preview counted.
    const exported = await exportSuite(context, params.suiteId, false, work, false);
    const data = readFileSync(exported.path);
    const claim = { slug: listing.slug, version: version.data, sha256: createHash('sha256').update(data).digest('hex') };
    const signature = signPackage(claim, key.privateKey);
    if (!verifyPackage(claim, signature, { [key.keyId]: key.publicKey })) throw new Error("The package's signature didn't check on this computer, so nothing was published.");

    const form = new FormData();
    form.set('package', new Blob([data], { type: 'application/octet-stream' }), `${listing.slug}-${version.data}.dsuite`);
    form.set('listing', JSON.stringify(listing));
    form.set('signature', JSON.stringify(signature));
    for (const [index, shot] of screenshots.entries()) form.set(`screenshot${index}`, new Blob([shot.data], { type: shot.type }), shot.name);
    const result = await client.json(endpoint(MARKET_HTTP.publish), PublishResult, form, { token, timeoutMs: 10 * 60_000 });
    if (result.slug !== claim.slug || result.version !== claim.version || result.sha256 !== claim.sha256) {
      throw new Error("The marketplace stored something other than what was sent. Check the listing on the site.");
    }
    store.savePublished(params.suiteId, { slug: listing.slug, listing });
    return result;
  } finally {
    removeTree(work);
  }
}

/** The files a package holds (as Publish's export picks them), their size as packed, and every literal secret in them. */
async function packageFiles(folder: string, suite: Suite): Promise<{ paths: string[]; bytes: number; secrets: string[] }> {
  const paths = await dsuiteFiles(folder, suite, false, false);
  let bytes = 0;
  const secrets: string[] = [];
  for (const path of paths) {
    const safe = safeBytes(path, readFileSync(join(folder, ...path.split('/'))));
    bytes += safe.data.length;
    for (const hit of safe.secrets) secrets.push(`${path} (${hit.where}, ${hit.pattern})`);
  }
  return { paths, bytes, secrets };
}

const secretsProblem = (secrets: string[]) =>
  `Secrets found, so it can't be published: ${secrets.slice(0, 10).join('; ')}${secrets.length > 10 ? `; and ${secrets.length - 10} more` : ''}. Move each into a key and use the key instead.`;

/** Images in the folder that can be screenshots: PNG, JPEG or WebP by their bytes, 2 MB at most. */
async function screenshotCandidates(folder: string): Promise<string[]> {
  const images: string[] = [];
  for (const path of await listFiles(folder)) {
    if (!IMAGE_NAME.test(path) || skipReason(path, false)) continue;
    const full = join(folder, ...path.split('/'));
    if (statSync(full).size > SCREENSHOT_BYTES) continue;
    if (imageType(readFileSync(full).subarray(0, 12))) images.push(path);
  }
  return images;
}

/** A screenshot by its path in the suite folder: refused outside it, over 2 MB, or not a PNG, JPEG or WebP. */
function readScreenshot(folder: string, path: string): { data: Buffer; type: string; name: string } {
  const root = realpathSync.native(folder);
  const full = resolve(root, path);
  let real: string;
  try {
    real = realpathSync.native(full);
  } catch {
    throw new Error(`There's no ${path} in the suite folder.`);
  }
  const inside = relative(root, real);
  if (!inside || inside.startsWith('..') || isAbsolute(inside) || skipReason(inside, false)) throw new Error(`${path} can't be a screenshot: it isn't an image in the suite folder.`);
  if (statSync(real).size > SCREENSHOT_BYTES) throw new Error(`${path} is over 2 MB; a screenshot can be 2 MB at most.`);
  const data = readFileSync(real);
  const type = imageType(data);
  if (!type) throw new Error(`${path} isn't a PNG, JPEG or WebP image.`);
  return { data, type, name: inside.replaceAll('\\', '/').split('/').pop()! };
}

/** A marketplace slug from a suite's name: lowercase letters, digits and dashes. */
export function slugFrom(name: string): string {
  const slug = name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/, '');
  return MarketSlug.safeParse(slug).success ? slug : 'suite';
}
