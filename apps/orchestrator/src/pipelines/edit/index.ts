import type { ServiceContext } from '../../context';
import { notBuilt, type HandlerGroup } from '../../handlers';

/** Editing without the chat, and chat reviews (M6 task 5). A skeleton until task 5 lands. */
export type EditingMethods =
  | 'pipelines.edit'
  | 'pipelines.files'
  | 'pipelines.readFile'
  | 'pipelines.agent'
  | 'pipelines.changeDiff'
  | 'pipelines.reviews'
  | 'pipelines.reviewDiff'
  | 'pipelines.review';

export function createEditingService(_context: ServiceContext): HandlerGroup<EditingMethods> & { closeAll(): Promise<void> } {
  return {
    'pipelines.edit': () => notBuilt('pipelines.edit'),
    'pipelines.files': () => notBuilt('pipelines.files'),
    'pipelines.readFile': () => notBuilt('pipelines.readFile'),
    'pipelines.agent': () => notBuilt('pipelines.agent'),
    'pipelines.changeDiff': () => notBuilt('pipelines.changeDiff'),
    'pipelines.reviews': () => [],
    'pipelines.reviewDiff': () => notBuilt('pipelines.reviewDiff'),
    'pipelines.review': () => notBuilt('pipelines.review'),
    closeAll: async () => {},
  };
}
