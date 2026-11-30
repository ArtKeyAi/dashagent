import { app } from 'electron';
import { build, serverUrl } from './launch-env';
import { prepareUpdater } from './updater';
import { downloadKind, errorText, feedUrl, needsManualDownload, readFeed } from './update-rules';

/** Well under CI's two minutes per system: the download is the app's own installer from 127.0.0.1. */
const LIMIT_MS = 100_000;

/**
 * M8, CI only (`DASHAGENT_UPDATE_SELFTEST=1`): the packaged app checks `DASHAGENT_SERVER_URL`'s stable feed, which
 * offers a newer version, and downloads it, so electron-updater verifies its sha512. A Mac without a Developer ID
 * checks only and expects the `.dmg` link. It prints one `[update-selftest]` line and exits 0, or 1 with the reason.
 * It never installs, starts no orchestrator and opens no window.
 */
export async function runUpdateSelfTest(): Promise<void> {
  const finish = (ok: boolean, line: string) => {
    process.stdout.write(`[update-selftest] ${ok ? 'OK' : 'FAIL'} ${line}\n`);
    app.exit(ok ? 0 : 1);
  };
  const timer = setTimeout(() => finish(false, `no answer within ${LIMIT_MS / 1000} s`), LIMIT_MS);
  try {
    const server = serverUrl();
    if (!server) return finish(false, 'no server: set DASHAGENT_SERVER_URL');
    const feed = feedUrl(server, 'stable');
    const updater = prepareUpdater(feed);
    // The download is checked, never installed: not on quit either.
    updater.autoInstallOnAppQuit = false;
    updater.disableDifferentialDownload = true;
    const current = app.getVersion();
    const result = await updater.checkForUpdates();
    if (!result) return finish(false, 'the updater is inactive in this build');
    if (!result.isUpdateAvailable) return finish(false, `no update offered (the feed lists ${result.updateInfo.version}; this is ${current})`);
    const manual = needsManualDownload(process.platform, build.macSigned);
    const linux = process.platform === 'linux' ? (process.env['APPIMAGE'] ? 'appimage' : 'deb') : null;
    const found = readFeed(result.updateInfo, { feed, kind: downloadKind(process.platform, manual, linux), manual, arch: process.arch });
    if (manual) {
      if (!found.manualUrl?.endsWith('.dmg')) return finish(false, `found ${found.version} but no .dmg to download`);
      return finish(true, `${current} -> ${found.version}: check only (no Developer ID), download link ${found.manualUrl}`);
    }
    const files = await updater.downloadUpdate();
    finish(true, `${current} -> ${found.version}: downloaded and sha512-verified ${files.length} file(s) from ${feed}`);
  } catch (error) {
    finish(false, `${errorText(error)} (${error instanceof Error ? error.message.split('\n')[0] : String(error)})`);
  } finally {
    clearTimeout(timer);
  }
}
