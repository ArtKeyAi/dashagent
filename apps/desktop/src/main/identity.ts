/**
 * Which app Windows thinks this is (M6b). Windows ties a toast to an AppUserModelID, and a click on a toast after the
 * app quits starts whatever is installed under that id. A done-check instance (`DASHAGENT_TEST_INSTANCE=1`, set only by
 * the harness's launch scripts) takes an id of its own, so its toasts can never start the user's installed Dashagent on
 * their real data. Without the variable nothing changes.
 */

/** electron-builder's `appId`: the installed Start-menu shortcut carries it. */
export const APP_ID = 'app.dashagent.desktop';
/** No shortcut carries it, so a toast clicked after a test instance quits starts nothing. */
export const TEST_APP_ID = 'app.dashagent.desktop.test';

export function isTestInstance(env: NodeJS.ProcessEnv = process.env): boolean {
  return env['DASHAGENT_TEST_INSTANCE'] === '1';
}

/** The id to set, or null to keep Electron's own (a development run, or another system). */
export function appUserModelId(options: { platform: NodeJS.Platform; packaged: boolean; test: boolean }): string | null {
  if (options.platform !== 'win32') return null;
  if (options.test) return TEST_APP_ID;
  return options.packaged ? APP_ID : null;
}

/**
 * M6e: a suite's own window and shortcuts on Windows. Its own id gives it a taskbar button apart from Dashagent's, and
 * pinning it pins the suite. A test instance's suites hang off the test id.
 */
export function suiteAppUserModelId(suiteId: string, test: boolean = isTestInstance()): string {
  return `${test ? TEST_APP_ID : APP_ID}.suite.${suiteId}`;
}

/** A test instance's notifications say so, on every system. */
export function notificationTitle(title: string, test: boolean = isTestInstance()): string {
  return test ? `${title} · Dashagent test` : title;
}
