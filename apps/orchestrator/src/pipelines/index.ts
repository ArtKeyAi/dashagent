import type { HandlerGroup } from '../handlers';
import { notBuilt } from '../handlers';
import type { ServiceContext } from '../context';

/** Pipelines and their runs (M3 task 4). */

export type PipelineMethods =
  | 'pipelines.list'
  | 'pipelines.get'
  | 'pipelines.add'
  | 'pipelines.remove'
  | 'pipelines.update'
  | 'runs.start'
  | 'runs.stop'
  | 'runs.resume'
  | 'runs.list'
  | 'runs.get'
  | 'runs.answer'
  | 'runs.decide'
  | 'runs.feedback'
  | 'runs.undo'
  | 'runs.estimate';

export function createPipelineService(_context: ServiceContext): HandlerGroup<PipelineMethods> & { closeAll(): Promise<void> } {
  return {
    'pipelines.list': () => notBuilt('pipelines.list'),
    'pipelines.get': () => notBuilt('pipelines.get'),
    'pipelines.add': () => notBuilt('pipelines.add'),
    'pipelines.remove': () => notBuilt('pipelines.remove'),
    'pipelines.update': () => notBuilt('pipelines.update'),
    'runs.start': () => notBuilt('runs.start'),
    'runs.stop': () => notBuilt('runs.stop'),
    'runs.resume': () => notBuilt('runs.resume'),
    'runs.list': () => notBuilt('runs.list'),
    'runs.get': () => notBuilt('runs.get'),
    'runs.answer': () => notBuilt('runs.answer'),
    'runs.decide': () => notBuilt('runs.decide'),
    'runs.feedback': () => notBuilt('runs.feedback'),
    'runs.undo': () => notBuilt('runs.undo'),
    'runs.estimate': () => notBuilt('runs.estimate'),
    closeAll: async () => {},
  };
}
