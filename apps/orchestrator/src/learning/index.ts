import type { ServiceContext } from '../context';
import { notBuilt, type HandlerGroup } from '../handlers';

/** The learning loop (M6 task 4): your words become rules, and long rules are consolidated. A skeleton until task 4 lands. */
export type LearningMethods = 'rules.list' | 'rules.learn' | 'rules.tidy';

export function createLearningService(_context: ServiceContext): HandlerGroup<LearningMethods> & { closeAll(): Promise<void> } {
  return {
    'rules.list': () => notBuilt('rules.list'),
    'rules.learn': () => notBuilt('rules.learn'),
    'rules.tidy': () => notBuilt('rules.tidy'),
    closeAll: async () => {},
  };
}
