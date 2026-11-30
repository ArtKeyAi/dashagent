import { createHash } from 'node:crypto';
import { DEFAULT_WORKFLOW, runElapsedMs, type AgentId, type CostEstimate } from '@dashagent/types';
import type { AgentFile, Suite } from '../load';
import type { RunRecord, StepResult } from './records';

/**
 * Estimates (M6d): what the next run of a workflow or an action will take is the average of its last five finished
 * runs: tokens, cost when the agents reported it, and the minutes it was going (M6e QA: its pauses left out).
 */

/** What an estimate is for: a workflow's runs (`default`, the SOP) or an action's tracked runs. */
export type EstimateTarget = { workflow: string } | { action: string };

/** How many finished runs an estimate averages. */
export const ESTIMATE_RUNS = 5;

/** Whether a run is one of the target's: a workflow's run (not a task), or an action's tracked run. */
export function isTargetRun(record: RunRecord, target: EstimateTarget): boolean {
  if ('action' in target) return record.kind === 'action' && record.action?.name === target.action;
  return record.kind === 'suite' && (record.workflow ?? DEFAULT_WORKFLOW) === target.workflow;
}

/** One finished run's totals: every step's tokens and cost (the orchestrator's included), and the time it was going. */
export interface RunSample {
  tokens: number | null;
  costUsd: number | null;
  durationMs: number;
}

export function runSample(record: Pick<RunRecord, 'startedAt' | 'endedAt' | 'pausedMs'>, results: Iterable<StepResult>): RunSample {
  let tokens: number | null = null;
  let costUsd: number | null = null;
  for (const { usage } of results) {
    if (usage.inputTokens !== null || usage.outputTokens !== null) tokens = (tokens ?? 0) + (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0);
    if (usage.costUsd !== null) costUsd = (costUsd ?? 0) + usage.costUsd;
  }
  return { tokens, costUsd, durationMs: runElapsedMs(record, record.endedAt ?? record.startedAt) };
}

/**
 * The newest `ESTIMATE_RUNS` completed runs of the target, newest first. A stopped or failed run says little about a
 * whole one (and an interrupted one's time ends where the app closed), so only completed runs count.
 */
export function lastRuns(records: Iterable<RunRecord>, target: EstimateTarget): RunRecord[] {
  return [...records]
    .filter((record) => record.status === 'completed' && record.endedAt !== null && isTargetRun(record, target))
    .sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0))
    .slice(0, ESTIMATE_RUNS);
}

/**
 * The average of the samples. A figure no run reported stays null. The basis is `sameVersion` ("from the last n runs",
 * as the app words it) with runs, `none` without.
 */
export function averageRuns(samples: readonly RunSample[]): CostEstimate {
  if (samples.length === 0) return { basis: 'none', runs: 0, costUsd: null, tokens: null, durationMs: null };
  const average = (values: Array<number | null>) => {
    const known = values.filter((value): value is number => value !== null);
    return known.length > 0 ? known.reduce((sum, value) => sum + value, 0) / known.length : null;
  };
  return {
    basis: 'sameVersion',
    runs: samples.length,
    costUsd: average(samples.map((sample) => sample.costUsd)),
    tokens: average(samples.map((sample) => sample.tokens)),
    durationMs: average(samples.map((sample) => sample.durationMs)),
  };
}

/**
 * A subagent turn's version, kept on its result (`StepResult.stepVersion`): it changes whenever the agent file,
 * `AGENTS.md`, the agent or the model change.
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
