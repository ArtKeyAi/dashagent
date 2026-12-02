import type { SuiteId } from '@halfdesk/types';

/**
 * M6e: the suite this window belongs to, when it's a suite's own window (main opens it with `?suite=<id>`, from the
 * suite's shortcut or "Open in its own window"). Null in the main window. It never changes while the page lives.
 */
export const windowSuite: SuiteId | null = (() => {
  const id = new URLSearchParams(window.location.search).get('suite');
  return id && /^[a-z0-9]{8}$/.test(id) ? id : null;
})();

/**
 * In a suite's own window, only that suite's items: the top bar's waiting list and Agents, the Agents panel and the
 * proposal popup never show another suite's runs (QA: Video Studio's approvals showed in SEO Studio's window).
 */
export function ofThisWindow<T extends { suiteId: SuiteId | null }>(items: T[]): T[] {
  return windowSuite ? items.filter((item) => item.suiteId === windowSuite) : items;
}
