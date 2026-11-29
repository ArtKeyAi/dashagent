import { createHash } from 'node:crypto';
import type { AgentId, CostEstimate, Usage } from '@dashagent/types';
import type { AgentFile, Suite } from '../load';

/**
 * Cost estimates (M3 "Cost"). A subagent turn's version changes whenever its agent file, `AGENTS.md`, the agent or the
 * model change, so an edited subagent stops borrowing figures from what it used to be. M6d: task 4 re-keys estimates to
 * workflows and actions.
 */

export function stepVersion(options: {
  suite: Pick<Suite, 'rules'>;
  agent: Pick<AgentFile, 'hash'>;
  agentId: AgentId;
  model: string | null;
}): string {
  const { suite, agent, agentId, model } = options;
  return createHash('sha256')
    .update([agent.hash, suite.rules ?? '', agentId, model ?? ''].join('\u0000'))
    .digest('hex')
    .slice(0, 16);
}

/** One finished, ok step from history. */
export interface UsageSample {
  suiteId: string;
  stepId: string;
  stepVersion: string;
  agentId: AgentId;
  model: string | null;
  usage: Usage;
  endedAt: number;
}

const SAME_VERSION_RUNS = 3;
const SIMILAR_RUNS = 10;

export function estimateStep(
  samples: readonly UsageSample[],
  target: { suiteId: string; stepId: string; stepVersion: string; agentId: AgentId; model: string | null },
): CostEstimate {
  const newest = [...samples].sort((a, b) => b.endedAt - a.endedAt);
  const sameStep = newest.filter((sample) => sample.suiteId === target.suiteId && sample.stepId === target.stepId);

  const sameVersion = sameStep.filter((sample) => sample.stepVersion === target.stepVersion).slice(0, SAME_VERSION_RUNS);
  if (sameVersion.length > 0) return summarize('sameVersion', sameVersion, median);

  const older = sameStep[0];
  if (older) return summarize('olderVersion', [older], median);

  const similar = newest
    .filter((sample) => sample.agentId === target.agentId && sample.model === target.model)
    .slice(0, SIMILAR_RUNS);
  if (similar.length > 0) return summarize('similarSteps', similar, mean);

  return { basis: 'none', runs: 0, costUsd: null, tokens: null, durationMs: null };
}

function summarize(
  basis: CostEstimate['basis'],
  samples: UsageSample[],
  combine: (values: number[]) => number,
): CostEstimate {
  const pick = (value: (usage: Usage) => number | null) => {
    const values = samples.map((sample) => value(sample.usage)).filter((item): item is number => item !== null);
    return values.length > 0 ? combine(values) : null;
  };
  return {
    basis,
    runs: samples.length,
    costUsd: pick((usage) => usage.costUsd),
    tokens: pick((usage) =>
      usage.inputTokens === null && usage.outputTokens === null ? null : (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0),
    ),
    durationMs: pick((usage) => usage.durationMs),
  };
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

function mean(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}
