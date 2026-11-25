import { readFileSync } from 'node:fs';
import type { AgentEvent } from '@dashagent/types';
import type { Reply, Translator } from './translate';

/**
 * Test helper for the scrubbed transcripts in `fixtures/`, recorded live on Codex CLI 0.160.0 (M2 spike).
 * Each line is `{"from":"codex"|"client","msg":…}`: one JSON-RPC message, in the order it was sent.
 */
export interface FixtureLine {
  from: 'codex' | 'client';
  msg: { id?: number | string; method?: string; params?: unknown; result?: unknown; error?: unknown };
}

export function readFixture(name: string): FixtureLine[] {
  return readFileSync(new URL(`./fixtures/${name}.jsonl`, import.meta.url), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as FixtureLine);
}

/** The result Codex sent for the client's first request with this method. */
export function resultOf(name: string, method: string): unknown {
  const lines = readFixture(name);
  const request = lines.find((line) => line.from === 'client' && line.msg.method === method);
  return lines.find((line) => line.from === 'codex' && line.msg.id === request?.msg.id && !line.msg.method)?.msg.result;
}

/**
 * Feeds Codex's side of a fixture through a translator, as the session driver would. The client's recorded
 * answers settle their requests, so the replay sees what the live session saw.
 */
export function replay(name: string, translator: Translator): { events: AgentEvent[]; replies: { id: number | string; reply: Reply }[] } {
  const events: AgentEvent[] = [];
  const replies: { id: number | string; reply: Reply }[] = [];
  for (const { from, msg } of readFixture(name)) {
    if (from === 'client') {
      if (msg.id !== undefined && !msg.method) translator.settle(String(msg.id));
      continue;
    }
    if (msg.method && msg.id !== undefined) {
      const step = translator.request(msg.id, msg.method, msg.params);
      if (step.reply) replies.push({ id: msg.id, reply: step.reply });
      events.push(...step.events);
    } else if (msg.method) {
      events.push(...translator.notification(msg.method, msg.params).events);
    } else if (!translator.threadId) {
      const thread = (msg.result as { thread?: { id?: string } } | undefined)?.thread;
      if (thread?.id) translator.setThread(thread.id);
    }
  }
  return { events, replies };
}
