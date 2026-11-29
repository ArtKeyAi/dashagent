import { DataScope } from '@/lib/data-scope';
import { ChatThread } from './chat-thread';

/** The app chat: drives every suite, agent and setting, with no suite of its own. The top bar says "Chat". */
export function ChatPage() {
  return (
    <DataScope>
      <ChatThread chatId="app" />
    </DataScope>
  );
}
