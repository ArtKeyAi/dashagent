import type { ServiceContext } from '../context';
import { notBuilt, type HandlerGroup } from '../handlers';
import type { PipelineInternals } from '../pipelines';

/** Outcomes you record on a run (M6 task 6). A skeleton until task 6 lands. */
export function createOutcomes(_context: ServiceContext, _pipelines: Pick<PipelineInternals, 'entry' | 'setOutcome' | 'detail'>): HandlerGroup<'runs.outcome'> {
  return { 'runs.outcome': () => notBuilt('runs.outcome') };
}
