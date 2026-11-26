import type { OutputFile, RunRequest, RunStatus, RunStep, Usage } from '@dashagent/types';
import { isLogPath } from '../records/paths';
import { firstMissing } from './progress';
import type { RunRecord, StepResult } from './records';

/** How a run looks to the app, from its record, its result files and what the runner holds in memory. */

/** A step being worked on: waiting for a lock, or running. */
export interface ActiveStep {
  stepId: string;
  startedAt: number | null;
  /** For example "the gpu lock (used by Weekly video)". */
  waitingFor: string | null;
}

/** What only the runner knows, while a run is live. */
export interface LiveState {
  /** Steps being worked on: one in steps mode, several when an orchestrator runs subagents side by side (M5b). */
  active: ActiveStep[];
  /** Open permission and question requests, from the step's agent or the coordinator (step id `coordinator`). */
  requests: RunRequest[];
}

/** A request from an agent makes the run wait. On disk it stays `running`, so a restart stops it. */
export function runStatus(record: RunRecord, live: LiveState | null): RunStatus {
  return record.status === 'running' && live && live.requests.length > 0 ? 'waiting' : record.status;
}

export function runSteps(
  record: RunRecord,
  results: ReadonlyMap<string, StepResult>,
  live: LiveState | null,
  title: (agent: string) => string,
): RunStep[] {
  const next = firstMissing(record.plan, results);
  return record.plan.map((step, index): RunStep => {
    const result = results.get(step.id) ?? null;
    const base: RunStep = {
      id: step.id,
      agent: step.agent,
      title: title(step.agent),
      status: 'pending',
      summary: result?.summary ?? null,
      error: result?.error ?? null,
      usage: result?.usage ?? null,
      startedAt: result?.startedAt ?? null,
      endedAt: result?.endedAt ?? null,
      waitingFor: null,
    };
    const active = live?.active.find((item) => item.stepId === step.id);
    if (live && active) {
      const asking = live.requests.some((request) => request.stepId === step.id);
      return {
        ...base,
        status: asking || active.waitingFor ? 'waiting' : 'running',
        summary: null,
        error: null,
        usage: null,
        startedAt: active.startedAt,
        endedAt: null,
        waitingFor: active.waitingFor ?? (asking ? 'your answer' : null),
      };
    }
    if (result) return { ...base, status: result.ok ? 'done' : 'failed' };
    if (index === next && record.status === 'waiting') {
      const gate = record.gates.find((item) => item.stepId === step.id && item.state === 'pending');
      return { ...base, status: 'waiting', waitingFor: gate ? `approval: ${gate.spec.label ?? gate.spec.kind}` : null };
    }
    if (index === next && record.status === 'stopped') return { ...base, status: 'stopped' };
    return base;
  });
}

/** Totals across the steps. A figure no step reported stays null. */
export function sumUsage(results: Iterable<StepResult>): Usage {
  const add = (total: number | null, value: number | null) => (value === null ? total : (total ?? 0) + value);
  const total: Usage = { inputTokens: null, outputTokens: null, costUsd: null, durationMs: 0 };
  for (const { usage } of results) {
    total.inputTokens = add(total.inputTokens, usage.inputTokens);
    total.outputTokens = add(total.outputTokens, usage.outputTokens);
    total.costUsd = add(total.costUsd, usage.costUsd);
    total.durationMs += usage.durationMs;
  }
  return total;
}

/** Only the pipeline's latest run can be resumed or undone, and only while nothing runs it. */
export function runFlags(record: RunRecord, latest: boolean, live: boolean): { canResume: boolean; canUndo: boolean } {
  const idle = latest && !live;
  return {
    canResume: idle && (record.status === 'stopped' || record.status === 'failed'),
    canUndo: idle && (record.status === 'completed' || record.status === 'failed' || record.status === 'stopped'),
  };
}

/**
 * The declared outputs (whether they exist or not), then every other file the run changed, except its record
 * collections' logs (`data/<collection>/run-…jsonl`): those are records, shown as data, not files.
 */
export function runOutputs(
  declared: readonly string[],
  changed: ReadonlyArray<{ path: string; change: 'added' | 'modified' | 'deleted' }>,
  exists: (path: string) => boolean,
): OutputFile[] {
  const changes = new Map(changed.map((file) => [file.path, file.change]));
  const seen = new Set<string>();
  const outputs: OutputFile[] = [];
  for (const path of declared) {
    if (seen.has(path)) continue;
    seen.add(path);
    outputs.push({ path, change: changes.get(path) ?? null, declared: true, exists: exists(path) });
  }
  for (const file of changed) {
    if (seen.has(file.path) || isLogPath(file.path)) continue;
    seen.add(file.path);
    outputs.push({ path: file.path, change: file.change, declared: false, exists: exists(file.path) });
  }
  return outputs;
}
