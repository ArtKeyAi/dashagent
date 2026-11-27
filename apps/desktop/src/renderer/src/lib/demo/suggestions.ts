import type { DemoContext, Handler } from './backend';

/**
 * Development only: suggested dashboard updates (M6b), in memory. Task 7a fills this in: suggestions waiting on the
 * SEO dashboard, their drafts, Accept, Discard and Adjust in chat, and the worst cases.
 */
export function suggestionsDemo(_context: DemoContext, _previous: Record<string, Handler>): Record<string, Handler> {
  return {
    'suggestions.list': async () => [],
  };
}
