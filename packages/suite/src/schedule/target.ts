import { createHash } from 'node:crypto';
import type { InputValues, RecordLink } from '@dashagent/types';
import type { Suite } from '../load';
import { fingerprintOf, type SafetySettings } from '../safety';

/** What a schedule runs (M6): a workflow with inputs or a data row. */
export interface ScheduleTargetRef {
  workflow: string;
  inputs: InputValues;
  record: RecordLink | null;
}

const sorted = (values: Record<string, unknown>) => Object.fromEntries(Object.entries(values).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

/**
 * What you pre-approved when you switched on a schedule's Skip approval (M6, M6d): its workflow as declared (its
 * instructions and subagents), the files of every subagent it may use, every action and its file (an agent may call any
 * of them), `AGENTS.md` (the SOP), the safety settings and the inputs. Any change gives another hash, and the schedule's
 * pre-approval pauses until you switch it on again. Task 4 adds action targets.
 *
 * `safety` is the suite's current safety settings (the orchestrator's `currentSafety`, which hashes files from disk).
 * Null when the workflow is gone.
 */
export function scheduleTargetHash(suite: Suite, target: ScheduleTargetRef, safety: SafetySettings): string | null {
  const workflow = suite.workflows.find((candidate) => candidate.id === target.workflow);
  if (!workflow) return null;
  const agents = [...workflow.agents].sort().map((name) => [name, suite.agents.find((agent) => agent.name === name)?.hash ?? null]);
  const actions = suite.actions
    .map((action) => [action.name, JSON.stringify({ ...action, hash: null }), action.hash] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const shape = {
    workflow: {
      inputs: workflow.inputs,
      instructions: workflow.instructions,
      agents: [...workflow.agents].sort(),
      tier: workflow.tier,
      maxTurns: workflow.maxTurns,
    },
    rules: suite.rules,
    agents,
    actions,
    // The safety settings, but only gated agents' files: an ungated agent this workflow can't reach changes nothing.
    safety: fingerprintOf({
      ...safety,
      agentHashes: Object.fromEntries(Object.entries(safety.agentHashes ?? {}).filter(([name]) => safety.gates[`agent:${name}`])),
    }),
    inputs: sorted(target.inputs),
    record: target.record,
  };
  return createHash('sha256').update(JSON.stringify(shape)).digest('hex');
}
