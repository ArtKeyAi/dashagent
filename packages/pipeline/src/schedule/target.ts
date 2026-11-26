import { createHash } from 'node:crypto';
import type { InputValues, RecordLink } from '@dashagent/types';
import type { Pipeline } from '../load';
import { fingerprintOf, type SafetySettings } from '../safety';

/** What a schedule runs (M6): a workflow with inputs or a data row. */
export interface ScheduleTargetRef {
  workflow: string;
  inputs: InputValues;
  record: RecordLink | null;
}

const sorted = (values: Record<string, unknown>) => Object.fromEntries(Object.entries(values).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

/**
 * What you pre-approved when you switched on a schedule's Skip approval (M6): its workflow as declared (steps, turned
 * off ones included, or the free workflow's instructions and subagents), the files of every agent it may use, every
 * named script (a subagent may call any of them), `AGENTS.md` for a free workflow, the safety settings and the inputs.
 * Any change gives another hash, and the schedule's pre-approval pauses until you switch it on again.
 *
 * `safety` is the pipeline's current safety settings (the orchestrator's `currentSafety`, which hashes files from disk).
 * Null when the workflow is gone.
 */
export function scheduleTargetHash(pipeline: Pipeline, target: ScheduleTargetRef, safety: SafetySettings): string | null {
  const workflow = pipeline.workflows.find((candidate) => candidate.id === target.workflow);
  if (!workflow) return null;
  const free = workflow.kind === 'free';
  const names = new Set<string>([...workflow.allSteps.filter((step) => !step.script).map((step) => step.agent), ...(free ? workflow.agents : [])]);
  const agents = [...names].sort().map((name) => [name, pipeline.agents.find((agent) => agent.name === name)?.hash ?? null]);
  const scripts = pipeline.scripts.map((script) => [script.name, script.path, script.hash] as const).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const shape = {
    workflow: {
      kind: workflow.kind,
      inputs: workflow.inputs,
      steps: workflow.allSteps.map((step) => ({ spec: step.spec, enabled: step.enabled })),
      instructions: workflow.instructions,
      agents: free ? [...workflow.agents].sort() : [],
      tier: workflow.tier,
      maxTurns: workflow.maxTurns,
    },
    coordinator: free ? { name: pipeline.coordinator, rules: workflow.instructions === null ? pipeline.rules : null } : null,
    agents,
    scripts,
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
