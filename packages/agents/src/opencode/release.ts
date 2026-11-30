import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { chmod, mkdir, readdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { DownloadProgress } from '@dashagent/types';
import { findOnPath, runCommand } from '../process';

/** The pinned OpenCode release the app downloads as its model engine (a user-installed OpenCode is never used). */
export const OPENCODE_VERSION = '2.3.2';

export interface ReleaseAsset {
  name: string;
  size: number;
  sha256: string;
}

/** Digests from the release's `SHA256SUMS` and GitHub asset metadata (M2 spike). */
export const PINNED_ASSETS: Record<string, ReleaseAsset> = {
  'win32-x64': { name: 'opencode-windows-x64.zip', size: 125_643_832, sha256: '8ad59f1992a0594d8bd72b5ed3be1f5bfffcd9d1756853eec7e5d3141c25be1f' },
  'win32-arm64': { name: 'opencode-windows-arm64.zip', size: 118_889_090, sha256: '13dabbf6874c8abfc7ff44bee0e64c3758e918a0e27f56f74173c353d56a842d' },
  'darwin-arm64': { name: 'opencode-darwin-arm64.zip', size: 109_126_744, sha256: '31ab5a06a29edc7e49b895f35c2b64ebfe7c7f0437b0f2581b006efcd79fee1a' },
  'darwin-x64': { name: 'opencode-darwin-x64.zip', size: 114_496_819, sha256: '1875a6d1106702f04c9468831563c061bd00337f891a1b4a6cd151155e6aaf5c' },
  'linux-x64': { name: 'opencode-linux-x64.tar.gz', size: 122_641_607, sha256: '563b5d663637226b6e3bb4bb6803281bc39b0d2cd88db06d674b6420aab009b0' },
  'linux-arm64': { name: 'opencode-linux-arm64.tar.gz', size: 121_172_970, sha256: '9d10185acdb72336e086e699ca363a6065f410fd3c1caed0dc8046e95ac06ccb' },
};

export function pinnedAsset(platform: NodeJS.Platform, arch: string): ReleaseAsset {
  const asset = PINNED_ASSETS[`${platform}-${arch}`];
  if (!asset) throw new Error(`The model engine has no download for ${platform} on ${arch}.`);
  return asset;
}

export function releaseUrl(asset: ReleaseAsset): string {
  return `https://github.com/anomalyco/opencode/releases/download/v${OPENCODE_VERSION}/${asset.name}`;
}

export const binaryName = (platform: NodeJS.Platform) => (platform === 'win32' ? 'opencode.exe' : 'opencode');

/** Where the private copy lives: `<dataDir>/opencode/2.3.2/opencode[.exe]`. */
export function privateBinary(dataDir: string, platform: NodeJS.Platform = process.platform): string {
  return join(dataDir, 'opencode', OPENCODE_VERSION, binaryName(platform));
}

export async function sha256File(file: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(createReadStream(file), hash);
  return hash.digest('hex');
}

/** Throws (after deleting the file) unless the file's sha256 is the pinned one. */
export async function verifyDownload(file: string, expected: string): Promise<void> {
  const actual = await sha256File(file);
  if (actual !== expected.toLowerCase()) {
    await rm(file, { force: true });
    throw new Error(`The model engine's download didn't match its pinned checksum, so it was deleted (expected ${expected}, got ${actual}).`);
  }
}

function systemTar(platform: NodeJS.Platform): string {
  if (platform === 'win32') return join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'tar.exe');
  return existsSync('/usr/bin/tar') ? '/usr/bin/tar' : (findOnPath('tar')[0] ?? 'tar');
}

export interface InstallOptions {
  dataDir: string;
  onProgress: (progress: DownloadProgress) => void;
  fetch?: typeof fetch;
  platform?: NodeJS.Platform;
  arch?: string;
}

/** Downloads the pinned asset, verifies it, unpacks it with the system `tar`, and moves it into place. */
export async function installPrivate({ dataDir, onProgress, fetch: fetchImpl = fetch, platform = process.platform, arch = process.arch }: InstallOptions): Promise<string> {
  let asset: ReleaseAsset | undefined;
  const report = (state: DownloadProgress['state'], receivedBytes: number, error: string | null = null) =>
    onProgress({ agentId: 'opencode', state, receivedBytes, totalBytes: asset?.size ?? null, error });
  const root = join(dataDir, 'opencode');
  const archive = join(root, 'download', `${OPENCODE_VERSION}-${platform}-${arch}.part`);
  const staging = join(root, `${OPENCODE_VERSION}.tmp`);
  const target = join(root, OPENCODE_VERSION);
  try {
    asset = pinnedAsset(platform, arch);
    await mkdir(join(root, 'download'), { recursive: true });
    report('downloading', 0);
    const response = await fetchImpl(releaseUrl(asset)).catch((error: unknown) => {
      throw new Error(`Couldn't download the model engine (${(error as Error).message}). Check the internet connection and try again.`);
    });
    if (!response.ok || !response.body) throw new Error(`The model engine's download failed: GitHub answered ${response.status}.`);
    let received = 0;
    let lastReport = 0;
    const body = Readable.fromWeb(response.body as import('node:stream/web').ReadableStream);
    body.on('data', (chunk: Buffer) => {
      received += chunk.length;
      if (Date.now() - lastReport > 250) {
        lastReport = Date.now();
        report('downloading', received);
      }
    });
    await pipeline(body, createWriteStream(archive));
    report('verifying', received);
    await verifyDownload(archive, asset.sha256);

    await rm(staging, { recursive: true, force: true });
    await mkdir(staging, { recursive: true });
    const unpacked = await runCommand(systemTar(platform), ['-xf', archive, '-C', staging], { timeoutMs: 300_000 });
    if (unpacked.code !== 0) throw new Error(`Unpacking the model engine failed: ${unpacked.stderr.trim() || `tar exit code ${unpacked.code}`}.`);
    const name = binaryName(platform);
    if (!(await readdir(staging)).includes(name)) throw new Error("The model engine's download has no program at its root.");
    if (platform !== 'win32') await chmod(join(staging, name), 0o755);
    await rm(target, { recursive: true, force: true });
    await rename(staging, target);
    await rm(archive, { force: true });
    report('done', received);
    return join(target, name);
  } catch (error) {
    await rm(staging, { recursive: true, force: true }).catch(() => {});
    await rm(archive, { force: true }).catch(() => {});
    report('failed', 0, (error as Error).message);
    throw error;
  }
}
