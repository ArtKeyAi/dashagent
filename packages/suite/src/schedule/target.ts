import { createHash } from 'node:crypto';
import type { ScheduleTarget } from '@dashagent/types';
import type { Suite } from '../load';
import { fingerprintOf, type SafetySettings } from '../safety';

/** What a schedule runs (M6, M6d): a workflow or an action, with inputs or a data row. */
export type ScheduleTargetRef = ScheduleTarget;

const sorted = (values: Record<string, unknown>) => Object.fromEntries(Object.entries(values).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
const byName = <T extends readonly [string, ...unknown[]]>(items: T[]) => items.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

/**
 * What you pre-approved when you switched on a schedule's Skip approval (M6, M6d), as a hash. Any change gives another
 * hash, and the schedule's pre-approval pauses until you switch it on again.
 * - A workflow: its declaration (instructions, subagents, tier, cap), `AGENTS.md` (the SOP), the files of the subagents
 *   it may use, and every action's declaration and file (an agent may call any of them).
 * - An action: its declaration and file.
 * - Both: the safety settings (gated subagents' files only) and the inputs or data row.
 *
 * `safety` is the suite's current safety settings (the orchestrator's `currentSafety`, which hashes files from disk).
 * Null when the workflow or action is gone.
 */
export function scheduleTargetHash(suite: Suite, target: ScheduleTargetRef, safety: SafetySettings): string | null {
  const actionShape = (action: Suite['actions'][number]) => [action.name, JSON.stringify({ ...action, hash: null }), action.hash] as const;
  const common = {
    // The safety settings, but only gated agents' files: an ungated agent the target can't reach changes nothing.
    safety: fingerprintOf({
      ...safety,
      agentHashes: Object.fromEntries(Object.entries(safety.agentHashes ?? {}).filter(([name]) => safety.gates[`agent:${name}`])),
    }),
    inputs: sorted(target.inputs),
    record: target.record,
  };
  let shape: object;
  if (target.kind === 'action') {
    const action = suite.actions.find((candidate) => candidate.name === target.name);
    if (!action) return null;
    shape = { action: actionShape(action), ...common };
  } else {
    const workflow = suite.workflows.find((candidate) => candidate.id === target.workflow);
    if (!workflow) return null;
    shape = {
      workflow: {
        inputs: workflow.inputs,
        instructions: workflow.instructions,
        agents: [...workflow.agents].sort(),
        tier: workflow.tier,
        maxTurns: workflow.maxTurns,
      },
      rules: suite.rules,
      agents: [...workflow.agents].sort().map((name) => [name, suite.agents.find((agent) => agent.name === name)?.hash ?? null]),
      actions: byName(suite.actions.map(actionShape)),
      ...common,
    };
  }
  return createHash('sha256').update(JSON.stringify(shape)).digest('hex');
}
