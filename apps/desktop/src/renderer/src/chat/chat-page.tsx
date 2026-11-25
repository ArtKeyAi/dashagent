import { ChatThread } from './chat-thread';

/** The app chat: drives every pipeline, agent and setting, with no pipeline of its own (M3 task 7). */
export function ChatPage() {
  return <ChatThread chatId="app" />;
}
