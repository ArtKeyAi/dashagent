import type { ContextApi } from '@dashagent/types';
import type { ServiceContext } from '../context';
import type { HandlerGroup } from '../handlers';

/**
 * Context for the agents (M6c): the app-wide, pipeline and step scopes, their notes, copied files and fetched pages.
 * Steps, tasks, coordinators, chats and the dashboard builder read them through `readPromptContext` in
 * `@dashagent/pipeline`. You change them in the app, or the chat behind a confirm card; a dashboard never can.
 */

export type ContextMethods = keyof ContextApi;

export function createContextService(_context: ServiceContext): HandlerGroup<ContextMethods> & { closeAll: () => Promise<void> } {
  // T1 (M6c) builds the store, the page fetch and the change records.
  const notYet = (method: ContextMethods) => () => Promise.reject(new Error(`${method} isn't available in this build yet.`));
  return {
    'context.get': notYet('context.get'),
    'context.steps': notYet('context.steps'),
    'context.setNotes': notYet('context.setNotes'),
    'context.addFile': notYet('context.addFile'),
    'context.addPage': notYet('context.addPage'),
    'context.refreshPage': notYet('context.refreshPage'),
    'context.remove': notYet('context.remove'),
    closeAll: async () => {},
  };
}
