import { access, appendFile, mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AgentId, ChatItem, type ChatId, type ChatSession } from '@dashagent/types';
import { z } from 'zod';

/**
 * A chat on disk, under `<data>/chats/<chatId>/`: `current.jsonl` holds the items in the order they were added (a newer
 * confirm or key card is appended too; the UI shows the latest one per request id), `meta.json` what the next session needs.
 * Conversations kept from before are `<time>.jsonl`, each with its `<time>.meta.json` (its agent session, to resume it).
 */

const TRANSCRIPT = 'current.jsonl';
const META = 'meta.json';
const KEPT = /^(\d+)\.jsonl$/;
/** The conversations `chat.sessions` lists, newest first. */
const KEPT_LISTED = 50;
const TITLE_LENGTH = 80;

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

/** Items from a transcript's text. Lines that don't read as an item (a torn last line) are skipped. */
function parseItems(text: string): ChatItem[] {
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
}

/** A conversation as `chat.sessions` lists it: its first message from the user as the title. */
export function sessionOf(id: string, items: ChatItem[], current: boolean, fallbackAt: number): ChatSession {
  const asked = items.filter((item): item is Extract<ChatItem, { type: 'user' }> => item.type === 'user');
  const first = asked[0]?.text.replace(/\s+/g, ' ').trim() ?? '';
  const title = first ? (first.length > TITLE_LENGTH ? `${first.slice(0, TITLE_LENGTH - 1).trimEnd()}…` : first) : null;
  return { id, current, title, at: items.at(-1)?.at ?? fallbackAt, messages: asked.length };
}

const exists = (path: string) => access(path).then(
  () => true,
  () => false,
);

export function openChatStore(folder: string) {
  const file = join(folder, TRANSCRIPT);
  let waiting: string[] = [];
  let writes: Promise<void> = Promise.resolve();

  /** A `<time>` no kept conversation has yet. */
  async function freeName(now: number): Promise<number> {
    let name = now;
    while (await exists(join(folder, `${name}.jsonl`))) name += 1;
    return name;
  }

  const store = {
    /** The items in order. */
    async items(): Promise<ChatItem[]> {
      return parseItems(await readFile(file, 'utf8').catch(() => ''));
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

    /**
     * Keeps the transcript as `<time>.jsonl`, with its meta beside it, and starts an empty one with fresh meta. An
     * empty conversation isn't kept.
     */
    async archive(now: number): Promise<void> {
      await writes;
      const name = await freeName(now);
      const kept = await rename(file, join(folder, `${name}.jsonl`)).then(
        () => true,
        (error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT') throw error;
          return false;
        },
      );
      if (kept) await rename(join(folder, META), join(folder, `${name}.meta.json`)).catch(() => {});
      await store.saveMeta(emptyMeta());
    },

    /** The conversations kept from before, newest first. */
    async kept(): Promise<ChatSession[]> {
      const names = await readdir(folder).catch(() => [] as string[]);
      const ids = names
        .flatMap((name) => KEPT.exec(name)?.[1] ?? [])
        .sort((a, b) => Number(b) - Number(a))
        .slice(0, KEPT_LISTED);
      return Promise.all(
        ids.map(async (id) => sessionOf(id, parseItems(await readFile(join(folder, `${id}.jsonl`), 'utf8').catch(() => '')), false, Number(id))),
      );
    },

    /** Makes a kept conversation the current one, with its agent session; the current one is kept first. */
    async restore(id: string, now: number): Promise<void> {
      const source = join(folder, `${id}.jsonl`);
      if (!/^\d+$/.test(id) || !(await exists(source))) throw new Error("That conversation isn't there any more.");
      await store.archive(now);
      await rename(source, file);
      await rename(join(folder, `${id}.meta.json`), join(folder, META)).catch(() => store.saveMeta(emptyMeta()));
    },
  };
  return store;
}

export type ChatStore = ReturnType<typeof openChatStore>;
