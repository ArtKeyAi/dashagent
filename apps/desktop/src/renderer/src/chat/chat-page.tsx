import { DataScope } from '@/lib/data-scope';
import { ChatThread } from './chat-thread';

/** The app chat: drives every pipeline, agent and setting, with no pipeline of its own. The top bar says "Chat". */
export function ChatPage() {
  return (
    <DataScope>
      <ChatThread chatId="app" />
    </DataScope>
  );
}
