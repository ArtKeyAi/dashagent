import { changeDiff } from '../../changes';
import type { ServiceContext } from '../../context';
import { notBuilt, type HandlerGroup } from '../../handlers';
import { openCheckpoints } from '../checkpoints';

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

export function createEditingService(context: ServiceContext): HandlerGroup<EditingMethods> & { closeAll(): Promise<void> } {
  return {
    'pipelines.edit': () => notBuilt('pipelines.edit'),
    'pipelines.files': () => notBuilt('pipelines.files'),
    'pipelines.readFile': () => notBuilt('pipelines.readFile'),
    'pipelines.agent': () => notBuilt('pipelines.agent'),
    async 'pipelines.changeDiff'({ pipelineId, changeId }) {
      const { folder } = await context.call('pipelines.get', { pipelineId });
      return changeDiff(context.dataDir, pipelineId, changeId, openCheckpoints({ dataDir: context.dataDir, pipelineId, folder }));
    },
    'pipelines.reviews': () => [],
    'pipelines.reviewDiff': () => notBuilt('pipelines.reviewDiff'),
    'pipelines.review': () => notBuilt('pipelines.review'),
    closeAll: async () => {},
  };
}
