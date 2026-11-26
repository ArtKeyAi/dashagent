import type { AgentId, UsageLimits } from '@dashagent/types';

/**
 * The usage guard's readings (M6 decision 5): the latest plan windows per agent. Fed by the sessions' own `limits`
 * events (free, every turn), by each check of the agent, and by a cheap `readUsage` when a reading is too old.
 */

/** A scheduled run refreshes a reading older than this before it starts. */
export const READING_MAX_AGE_MS = 5 * 60_000;

export function createUsageCache(read: (agentId: AgentId) => Promise<UsageLimits | null>, now: () => number = Date.now) {
  const readings = new Map<AgentId, UsageLimits>();
  const reading = new Map<AgentId, Promise<UsageLimits | null>>();

  /** Keeps the newer of what's cached and `usage`. */
  function note(agentId: AgentId, usage: UsageLimits | null): void {
    if (!usage) return;
    const current = readings.get(agentId);
    if (!current || usage.checkedAt >= current.checkedAt) readings.set(agentId, usage);
  }

  return {
    note,
    get: (agentId: AgentId): UsageLimits | null => readings.get(agentId) ?? null,
    /**
     * The reading, read again first when it's older than `maxAgeMs` (or missing). A read that fails or gives nothing
     * keeps what's cached. Reads of one agent at the same time are shared.
     */
    async fresh(agentId: AgentId, maxAgeMs = READING_MAX_AGE_MS): Promise<UsageLimits | null> {
      const current = readings.get(agentId);
      if (current && now() - current.checkedAt <= maxAgeMs) return current;
      let pending = reading.get(agentId);
      if (!pending) {
        pending = read(agentId)
          .catch(() => null)
          .finally(() => reading.delete(agentId));
        reading.set(agentId, pending);
      }
      note(agentId, await pending);
      return readings.get(agentId) ?? null;
    },
  };
}

export type UsageCache = ReturnType<typeof createUsageCache>;
