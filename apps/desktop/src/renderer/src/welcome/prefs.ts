/**
 * Per-install conveniences, kept in localStorage: whether the Welcome page has shown once, and whether the user hid
 * Getting started from the sidebar. If storage is unavailable, the app behaves as on a first run.
 */

const SEEN = 'dashagent.seenWelcome';
const HIDDEN = 'dashagent.hideWelcome';

function read(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function remember(key: string): void {
  try {
    localStorage.setItem(key, '1');
  } catch {
    // Nothing to do: it shows again next time.
  }
}

export const seenWelcome = () => read(SEEN);
export const rememberWelcome = () => remember(SEEN);
export const welcomeHidden = () => read(HIDDEN);
export const hideWelcome = () => remember(HIDDEN);
