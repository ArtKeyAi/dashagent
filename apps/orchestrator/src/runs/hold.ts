import { parseUsageLimit } from '@dashagent/agents';
import { usageHold, type RunRecord } from '@dashagent/pipeline';
import type { AgentId } from '@dashagent/types';
import { readingText, limitMessage, usedUpReason } from '../usage/text';
import type { Live, RunKit } from './kit';

/**
 * The usage guard in runs (M6 decision 5). Only scheduled runs are held: at their start, and before each step, subagent
 * turn and orchestrator turn while a plan window is used up, and when a turn fails with the agent's usage limit.
 *
 * A held run keeps `status: running` (nothing waits for you, so never `waiting`) with `held` saved on its record, and
 * its loop ends: no session, bridge call or timer stays open for hours. The scheduler continues it at `held.until`
 * (or rechecks every 15 minutes when the agent gave no reset), across a restart too, through `runs.resume` with its own
 * origin, which keeps the run's pre-approval when the schedule's target is unchanged.
 */

/** The guard holds only runs a schedule started; runs you start fail as before. */
export const guarded = (record: RunRecord) => record.startedBy === 'schedule';

const agentName = (kit: RunKit, agentId: AgentId) => {
  try {
    return kit.context.registry.info(agentId).name;
  } catch {
    return agentId;
  }
};

/** Saves the hold on the record, then ends the live loop: every part of the run sees it as stopped, and `drive` leaves the record as it is. */
function enterHold(kit: RunKit, record: RunRecord, state: Live, agentId: AgentId, until: number | null, reason: string): void {
  record.held = { until, agentId, reason };
  record.status = 'running';
  state.held = true;
  kit.changed(record, true);
  state.abort.abort();
}

/**
 * Holds a scheduled run while the agent its next session runs on has a used-up window. True when it held. M6b: routing
 * moves movable work off a used-up agent first, so this holds only pinned or unmovable work, or work with nowhere to go.
 */
export function holdIfLimited(kit: RunKit, record: RunRecord, state: Live, agentId: AgentId = record.agentId): boolean {
  if (!guarded(record) || state.abort.signal.aborted) return false;
  const hold = usageHold(kit.context.registry.limits.get(agentId), kit.now());
  if (!hold) return false;
  enterHold(kit, record, state, agentId, hold.until, usedUpReason(agentName(kit, agentId), hold.windows));
  return true;
}

/**
 * At a scheduled run's start (or continuation): the reading, refreshed when older than 5 minutes, then the check. M6b:
 * on the agent the run's next session routes to (an orchestrator or a coordinator keeps the run's agent).
 */
export async function holdAtStart(kit: RunKit, record: RunRecord, state: Live, agentId: AgentId = record.agentId): Promise<boolean> {
  if (!guarded(record)) return false;
  const reading = await kit.context.registry.limits.fresh(agentId).catch(() => null);
  console.log(`[orchestrator] Scheduled run ${record.number} of ${record.pipelineId} starts under ${agentName(kit, agentId)}: ${readingText(reading)}.`);
  return holdIfLimited(kit, record, state, agentId);
}

/**
 * After a turn that failed with the agent's usage limit: a scheduled run holds until the reset (the turn runs again
 * when it continues); a run you started fails, with the reset time in its message. Returns the error to keep.
 */
export function afterLimit(kit: RunKit, record: RunRecord, state: Live, error: string | null, agentId: AgentId = record.agentId): string | null {
  const limit = parseUsageLimit(error);
  if (!limit) return error;
  const name = agentName(kit, agentId);
  if (guarded(record) && !state.abort.signal.aborted) {
    enterHold(kit, record, state, agentId, limit.resetsAt !== null && limit.resetsAt > kit.now() ? limit.resetsAt : null, `${name}'s usage limit is reached.`);
  }
  return limitMessage(name, limit, kit.now());
}
