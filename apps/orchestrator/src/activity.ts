import { randomUUID } from 'node:crypto';
import type { ActivityItem } from '@dashagent/types';
import type { Emit } from './handlers';

/** Every agent the app has working right now: steps, coordinators, chats in a turn, agent tests. Feeds the top bar's counter. */
export function createActivity(emit: Emit, now = Date.now) {
  const items = new Map<string, ActivityItem>();
  const changed = () => emit({ name: 'activity.changed', payload: list() });
  const list = () => [...items.values()].sort((a, b) => a.since - b.since);

  return {
    list,
    /** Marks an agent as working. Call the returned function when it stops; calling it twice is fine. */
    start(item: Omit<ActivityItem, 'id' | 'since'>): () => void {
      const id = randomUUID();
      items.set(id, { ...item, id, since: now() });
      changed();
      return () => {
        if (items.delete(id)) changed();
      };
    },
  };
}

export type Activity = ReturnType<typeof createActivity>;
