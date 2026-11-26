import type { ServiceContext } from '../context';
import { notBuilt, type HandlerGroup } from '../handlers';

/** Outcomes you record on a run (M6 task 6). A skeleton until task 6 lands. */
export function createOutcomes(_context: ServiceContext): HandlerGroup<'runs.outcome'> {
  return { 'runs.outcome': () => notBuilt('runs.outcome') };
}
