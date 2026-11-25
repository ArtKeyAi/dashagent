import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PINNED_ASSETS, pinnedAsset, releaseUrl, verifyDownload } from './release';

describe('OpenCode release pin', () => {
  it('pins the same digests as the release\'s SHA256SUMS', () => {
    const sums = new Map(
      readFileSync(new URL('./fixtures/SHA256SUMS', import.meta.url), 'utf8')
        .trim()
        .split('\n')
        .map((line) => line.trim().split(/\s+/))
        .map(([digest, name]) => [name, digest]),
    );
    for (const asset of Object.values(PINNED_ASSETS)) expect(sums.get(asset.name)).toBe(asset.sha256);
    expect(releaseUrl(pinnedAsset('win32', 'x64'))).toBe('https://github.com/anomalyco/opencode/releases/download/v2.3.2/opencode-windows-x64.zip');
    expect(() => pinnedAsset('freebsd', 'x64')).toThrow(/no pinned OpenCode 2\.3\.2 download for freebsd on x64/);
  });

  it('accepts a matching download and deletes a mismatched one', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'oc-pin-'));
    const file = join(dir, 'asset.zip');
    writeFileSync(file, 'hello');
    await expect(verifyDownload(file, '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824')).resolves.toBeUndefined();
    await expect(verifyDownload(file, '0'.repeat(64))).rejects.toThrow(/didn't match its pinned checksum/);
    expect(existsSync(file)).toBe(false);
  });
});
