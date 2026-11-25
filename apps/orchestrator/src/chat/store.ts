import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AgentId, ChatItem, type ChatId } from '@dashagent/types';
import { z } from 'zod';

/**
 * A chat on disk, under `<data>/chats/<chatId>/`: `current.jsonl` holds the items in the order they were added (a newer
 * confirm or key card is appended too; the UI shows the latest one per request id), `meta.json` what the next session needs.
 */

const TRANSCRIPT = 'current.jsonl';
const META = 'meta.json';

/** A deleting action the agent asked for, run by the app once the user confirms. */
export const PendingAction = z.object({ method: z.string(), params: z.unknown(), title: z.string() });
export type PendingAction = z.infer<typeof PendingAction>;

export const ChatMeta = z.object({
  agentId: AgentId.nullable().catch(null),
  /** The agent's own session id, to resume. */
  sessionId: z.string().nullable().catch(null),
  /** Confirm cards still waiting, by request id. */
  pending: z.record(z.string(), PendingAction).catch({}),
  /** What the user did that the agent hasn't been told yet (a confirm clicked, a key saved). */
  notes: z.array(z.string()).catch([]),
});
export type ChatMeta = z.infer<typeof ChatMeta>;

const emptyMeta = (): ChatMeta => ({ agentId: null, sessionId: null, pending: {}, notes: [] });

export const chatFolder = (dataDir: string, chatId: ChatId) => join(dataDir, 'chats', chatId);

export function openChatStore(folder: string) {
  const file = join(folder, TRANSCRIPT);
  let waiting: string[] = [];
  let writes: Promise<void> = Promise.resolve();

  return {
    /** The items in order. Lines that don't read as an item (a torn last line) are skipped. */
    async items(): Promise<ChatItem[]> {
      const text = await readFile(file, 'utf8').catch(() => '');
      const items: ChatItem[] = [];
      for (const line of text.split('\n')) {
        if (!line.trim()) continue;
        try {
          const parsed = ChatItem.safeParse(JSON.parse(line));
          if (parsed.success) items.push(parsed.data);
        } catch {
          // A line cut short by a crash.
        }
      }
      return items;
    },

    /** Appends in order; lines written close together go out in one write. */
    append(item: ChatItem): Promise<void> {
      waiting.push(JSON.stringify(item));
      if (waiting.length === 1) {
        writes = writes
          .then(async () => {
            const batch = waiting;
            waiting = [];
            await mkdir(folder, { recursive: true });
            await appendFile(file, `${batch.join('\n')}\n`);
          })
          .catch((error: unknown) => console.error(`[orchestrator] Couldn't save a chat item: ${(error as Error).message}`));
      }
      return writes;
    },

    /** Resolves once every item appended so far is on disk. */
    flushed(): Promise<void> {
      return writes;
    },

    async meta(): Promise<ChatMeta> {
      try {
        return ChatMeta.parse(JSON.parse(await readFile(join(folder, META), 'utf8')));
      } catch {
        return emptyMeta();
      }
    },

    async saveMeta(meta: ChatMeta): Promise<void> {
      await mkdir(folder, { recursive: true });
      await writeFile(join(folder, META), JSON.stringify(meta, null, 2));
    },

    /** Keeps the transcript as `<time>.jsonl` and starts an empty one, with fresh meta. */
    async archive(now: number): Promise<void> {
      await writes;
      await rename(file, join(folder, `${now}.jsonl`)).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
      });
      await this.saveMeta(emptyMeta());
    },
  };
}

export type ChatStore = ReturnType<typeof openChatStore>;
