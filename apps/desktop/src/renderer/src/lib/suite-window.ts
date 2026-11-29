import type { SuiteId } from '@dashagent/types';

/**
 * M6e: the suite this window belongs to, when it's a suite's own window (main opens it with `?suite=<id>`, from the
 * suite's shortcut or "Open in its own window"). Null in the main window. It never changes while the page lives.
 */
export const windowSuite: SuiteId | null = (() => {
  const id = new URLSearchParams(window.location.search).get('suite');
  return id && /^[a-z0-9]{8}$/.test(id) ? id : null;
})();
