import { LIMIT_WITHOUT_RESET_MS, parseUsageLimit, type UsageError } from '@dashagent/agents';
import type { AgentId, UsageLimits, UsageWindow } from '@dashagent/types';

/**
 * The usage guard's readings (M6 decision 5): the latest plan windows per agent. Fed by the sessions' own `limits`
 * events (free, every turn), by each check of the agent, and by a cheap `readUsage` when a reading is too old.
 * M6b: also the usage-limit failures every session reports (an agent is limited until its reset), and the done-check's
 * injected readings (`DASHAGENT_TEST_USAGE`), which stand in for an agent's real ones everywhere they're read.
 */

/** A scheduled run refreshes a reading older than this before it starts. */
export const READING_MAX_AGE_MS = 5 * 60_000;

export function createUsageCache(
  read: (agentId: AgentId) => Promise<UsageLimits | null>,
  now: () => number = Date.now,
  overrides: Partial<Record<AgentId, UsageWindow[]>> = {},
) {
  const readings = new Map<AgentId, UsageLimits>();
  const reading = new Map<AgentId, Promise<UsageLimits | null>>();
  let errors: UsageError[] = [];
  const listeners = new Set<(agentId: AgentId) => void>();
  const changed = (agentId: AgentId) => {
    for (const listener of listeners) {
      try {
        listener(agentId);
      } catch (error) {
        console.error('[orchestrator] A usage listener failed:', error);
      }
    }
  };

  const inForce = (item: UsageError, at: number) => (parseUsageLimit(item.error)?.resetsAt ?? item.at + LIMIT_WITHOUT_RESET_MS) > at;

  const injected = (agentId: AgentId): UsageLimits | null => {
    const windows = overrides[agentId];
    return windows ? { windows, checkedAt: now() } : null;
  };

  /** Keeps the newer of what's cached and `usage`. */
  function note(agentId: AgentId, usage: UsageLimits | null): void {
    if (!usage) return;
    const current = readings.get(agentId);
    if (current && usage.checkedAt < current.checkedAt) return;
    readings.set(agentId, usage);
    changed(agentId);
  }

  return {
    note,
    get: (agentId: AgentId): UsageLimits | null => injected(agentId) ?? readings.get(agentId) ?? null,
    /**
     * The reading, read again first when it's older than `maxAgeMs` (or missing). A read that fails or gives nothing
     * keeps what's cached. Reads of one agent at the same time are shared.
     */
    async fresh(agentId: AgentId, maxAgeMs = READING_MAX_AGE_MS): Promise<UsageLimits | null> {
      const fake = injected(agentId);
      if (fake) return fake;
      const current = readings.get(agentId);
      // `maxAgeMs` 0 always reads (`agents.usage`), even within the millisecond of the last reading.
      if (current && now() - current.checkedAt < maxAgeMs) return current;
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
    /** M6b: a session ended on the agent's usage limit (the `[usage_limit]` marker): it counts as limited until its reset. */
    noteError(agentId: AgentId, error: string | null | undefined): void {
      if (!parseUsageLimit(error)) return;
      const at = now();
      // The same failure seen twice (by the watcher, then by the session's caller) is one.
      if (errors.some((item) => item.agentId === agentId && item.error === error && at - item.at < 60_000)) return;
      errors = [...errors.filter((item) => inForce(item, at)), { agentId, error, at }];
      changed(agentId);
    },
    /** The usage-limit failures still in force, for `limitedAgents`. */
    errors: (): UsageError[] => errors.filter((item) => inForce(item, now())),
    /** Called with the agent whenever its reading or its limit changes. */
    onChange(listener: (agentId: AgentId) => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export type UsageCache = ReturnType<typeof createUsageCache>;
