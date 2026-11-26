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
function enterHold(kit: RunKit, record: RunRecord, state: Live, until: number | null, reason: string): void {
  record.held = { until, agentId: record.agentId, reason };
  record.status = 'running';
  state.held = true;
  kit.changed(record, true);
  state.abort.abort();
}

/** Holds a scheduled run while the agent's latest reading has a used-up window. True when it held. */
export function holdIfLimited(kit: RunKit, record: RunRecord, state: Live): boolean {
  if (!guarded(record) || state.abort.signal.aborted) return false;
  const hold = usageHold(kit.context.registry.limits.get(record.agentId), kit.now());
  if (!hold) return false;
  enterHold(kit, record, state, hold.until, usedUpReason(agentName(kit, record.agentId), hold.windows));
  return true;
}

/** At a scheduled run's start (or continuation): the reading, refreshed when older than 5 minutes, then the check. */
export async function holdAtStart(kit: RunKit, record: RunRecord, state: Live): Promise<boolean> {
  if (!guarded(record)) return false;
  const reading = await kit.context.registry.limits.fresh(record.agentId).catch(() => null);
  console.log(`[orchestrator] Scheduled run ${record.number} of ${record.pipelineId} starts under ${agentName(kit, record.agentId)}: ${readingText(reading)}.`);
  return holdIfLimited(kit, record, state);
}

/**
 * After a turn that failed with the agent's usage limit: a scheduled run holds until the reset (the turn runs again
 * when it continues); a run you started fails, with the reset time in its message. Returns the error to keep.
 */
export function afterLimit(kit: RunKit, record: RunRecord, state: Live, error: string | null): string | null {
  const limit = parseUsageLimit(error);
  if (!limit) return error;
  const name = agentName(kit, record.agentId);
  if (guarded(record) && !state.abort.signal.aborted) {
    enterHold(kit, record, state, limit.resetsAt !== null && limit.resetsAt > kit.now() ? limit.resetsAt : null, `${name}'s usage limit is reached.`);
  }
  return limitMessage(name, limit, kit.now());
}
