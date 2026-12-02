import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { app } from 'electron';
import { isTestInstance } from './identity';
import { launchEnv, mayUseTestServer, resolveServerUrl } from './update-rules';

/**
 * M8: how this build was made, and the environment fixed before anything else reads it. `index.ts` imports this
 * module first, so the update-test build is a test instance with its own folders from the first line, and the
 * orchestrator inherits the same.
 */

// Before the rename to Halfdesk these variables were DASHAGENT_*. A script that still sets the old names (a test
// instance's own folders, above all) gets the same run, never one on the user's real data.
for (const [name, value] of Object.entries(process.env)) {
  if (name.startsWith('DASHAGENT_') && value !== undefined) process.env[`HALFDESK_${name.slice('DASHAGENT_'.length)}`] ??= value;
}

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
 * The server for updates and the marketplace, or null when this build has none. Where `allowsTestServer`, it may point
 * elsewhere with `HALFDESK_SERVER_URL`; a release build never does, test instance or not.
 */
export function serverUrl(): string | null {
  return resolveServerUrl({
    built: build.serverUrl,
    override: process.env['HALFDESK_SERVER_URL'],
    overridable: allowsTestServer(),
  });
}

/** Never in a test instance or the update-test build, so they can't take `halfdesk://` links from the user's app. */
export function mayRegisterProtocol(): boolean {
  return app.isPackaged && !isTestInstance() && !build.updateTest;
}
