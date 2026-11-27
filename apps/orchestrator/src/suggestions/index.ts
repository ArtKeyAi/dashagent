import type { ServiceContext } from '../context';
import type { HandlerGroup } from '../handlers';

/** Suggested dashboard updates (M6b task 5). Until then, none are made. */

export type SuggestionMethods = 'suggestions.list' | 'suggestions.diff' | 'suggestions.accept' | 'suggestions.discard' | 'suggestions.revise' | 'suggestions.fail';

export const SUGGESTIONS_NOT_BUILT = 'Not built yet (M6b task 5).';

const notBuilt = (): never => {
  throw new Error(SUGGESTIONS_NOT_BUILT);
};

export function createSuggestionService(_context: ServiceContext): HandlerGroup<SuggestionMethods> & { closeAll(): Promise<void> } {
  return {
    'suggestions.list': () => [],
    'suggestions.diff': () => [],
    'suggestions.accept': notBuilt,
    'suggestions.discard': notBuilt,
    'suggestions.revise': notBuilt,
    'suggestions.fail': notBuilt,
    closeAll: async () => {},
  };
}
