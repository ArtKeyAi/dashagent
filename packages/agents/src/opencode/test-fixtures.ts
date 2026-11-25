import { readFileSync } from 'node:fs';
import type { AgentEvent } from '@dashagent/types';
import { createTranslator } from './translate';

/**
 * Test helper for `fixtures/`: scrubbed `GET /api/event` streams recorded live on OpenCode 2.3.2
 * (M2 spike and adapter task). Ids are rewritten (`ses_1`, `per_1`, `tool_1`, …) and paths use `C:\Users\user`.
 */
export const FIXTURE_CWD = 'C:\\Users\\user\\work';

export function readEvents(name: string): unknown[] {
  return readFileSync(new URL(`./fixtures/${name}.jsonl`, import.meta.url), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as unknown);
}

export function readJson<T>(name: string): T {
  return JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')) as T;
}

/**
 * Replays a fixture through a translator rooted at its first top-level session. Requests are settled
 * as the session driver would when the user answers (`reject` marks the permission declined).
 */
export function replay(name: string, { answer = 'allow' }: { answer?: 'allow' | 'reject' | 'none' } = {}) {
  const raw = readEvents(name);
  const root = raw.find((event) => {
    const { type, data } = event as { type: string; data: { parentID?: string; sessionID?: string } };
    return type === 'session.created' && !data.parentID;
  }) as { data: { sessionID: string; model?: { providerID: string } } };
  const translator = createTranslator({ cwd: FIXTURE_CWD });
  translator.setRoot(root.data.sessionID, root.data.model?.providerID ?? null);
  const events: AgentEvent[] = [];
  const children: string[] = [];
  for (const event of raw) {
    const step = translator.push(event);
    if (step.childSessionId) children.push(step.childSessionId);
    for (const out of step.events) {
      events.push(out);
      if ((out.type === 'permission' || out.type === 'question') && answer !== 'none') translator.settle(out.requestId, answer === 'reject');
    }
  }
  const of = <T extends AgentEvent['type']>(type: T) => events.filter((event): event is Extract<AgentEvent, { type: T }> => event.type === type);
  return { events, of, children, translator, text: of('text').map((event) => event.delta).join('') };
}
