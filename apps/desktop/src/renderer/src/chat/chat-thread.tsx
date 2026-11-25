import type { ChatId } from '@dashagent/types';

/** One chat: a pipeline's, or the app chat (M3 task 7). */
export function ChatThread({ chatId }: { chatId: ChatId }) {
  return <div className="p-6 text-body text-fg-secondary">Chat {chatId}</div>;
}
