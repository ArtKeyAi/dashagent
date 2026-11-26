import type { ServiceContext } from '../context';
import type { HandlerGroup } from '../handlers';

/** What waits for you across pipelines (M6 task 3). A skeleton until task 3 lands. */
export function createAttention(_context: ServiceContext): HandlerGroup<'attention.list'> {
  return { 'attention.list': () => [] };
}
