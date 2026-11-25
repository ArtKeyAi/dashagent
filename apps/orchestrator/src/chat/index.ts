import type { HandlerGroup } from '../handlers';
import { notBuilt } from '../handlers';
import type { ServiceContext } from '../context';

/** The chats: one per pipeline, plus the app chat (M3 task 5). */

export type ChatMethods = 'chat.open' | 'chat.send' | 'chat.stop' | 'chat.answer' | 'chat.reset' | 'pipelines.optimize';

export function createChatService(_context: ServiceContext): HandlerGroup<ChatMethods> & { closeAll(): Promise<void> } {
  return {
    'chat.open': () => notBuilt('chat.open'),
    'chat.send': () => notBuilt('chat.send'),
    'chat.stop': () => notBuilt('chat.stop'),
    'chat.answer': () => notBuilt('chat.answer'),
    'chat.reset': () => notBuilt('chat.reset'),
    'pipelines.optimize': () => notBuilt('pipelines.optimize'),
    closeAll: async () => {},
  };
}
