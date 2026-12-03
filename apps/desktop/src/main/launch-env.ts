import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { app } from 'electron';
import { isTestInstance } from './identity';
import { launchEnv, mayUseTestServer, resolveServerUrl, usesBuiltServer } from './update-rules';

/**
 * M8: how this build was made, and the environment fixed before anything else reads it. `index.ts` imports this
 * module first, so the update-test build is a test instance with its own folders from the first line, and the
 * orchestrator inherits the same.
 */

/** electron-vite writes these from the build's environment (`MAIN_VITE_*`). */
export const build = {
  serverUrl: import.meta.env.MAIN_VITE_SERVER_URL ?? '',
  /** The update-test build (`MAIN_VITE_FLAVOUR=updatetest`). */
  updateTest: import.meta.env.MAIN_VITE_FLAVOUR === 'updatetest',
  /** Signed with a Developer ID: Squirrel.Mac then installs updates itself. */
  macSigned: import.meta.env.MAIN_VITE_MAC_SIGNED === '1',
};

/** `HALFDESK_UPDATE_SELFTEST=1`: check and download from `HALFDESK_SERVER_URL`, print the result and exit (CI). */
export const updateSelfTest = process.env['HALFDESK_UPDATE_SELFTEST'] === '1';

Object.assign(
  process.env,
  launchEnv({
    flavour: build.updateTest ? 'updatetest' : undefined,
    selfTest: updateSelfTest,
    env: process.env,
    folders: { home: app.getPath('home'), appData: app.getPath('appData'), temp: () => mkdtempSync(join(tmpdir(), 'halfdesk-selftest-')) },
  }),
);

/** A development run, the update-test build and the update self-test may take another server and test keys. */
export function allowsTestServer(): boolean {
  return mayUseTestServer({ packaged: app.isPackaged, updateTest: build.updateTest, selfTest: updateSelfTest });
}

/**
 * The server for updates and the marketplace, or null when this run has none. Where `allowsTestServer`, it may point
 * elsewhere with `HALFDESK_SERVER_URL`; a release build never does, test instance or not. Only the installed app uses
 * the built-in server (`usesBuiltServer`), so development runs and test instances never reach the real one by default.
 */
export function serverUrl(): string | null {
  const useBuilt = usesBuiltServer({ packaged: app.isPackaged, testInstance: isTestInstance(), updateTest: build.updateTest });
  return resolveServerUrl({
    built: useBuilt ? build.serverUrl : undefined,
    override: process.env['HALFDESK_SERVER_URL'],
    overridable: allowsTestServer(),
  });
}

/** Never in a test instance or the update-test build, so they can't take `halfdesk://` links from the user's app. */
export function mayRegisterProtocol(): boolean {
  return app.isPackaged && !isTestInstance() && !build.updateTest;
}
