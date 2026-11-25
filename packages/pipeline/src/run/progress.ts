import type { GateSpec } from '@dashagent/types';
import type { GateRecord, StepResult } from './records';

/** Where a run stands, from its plan and the result files on disk. */

/** The index of the first planned step without an ok result, or -1 when every step is done. Resume starts here. */
export function firstMissing(plan: ReadonlyArray<{ id: string }>, results: ReadonlyMap<string, StepResult>): number {
  return plan.findIndex((step) => results.get(step.id)?.ok !== true);
}

/** Whether a step's gate makes it wait: plain approvals always; the always-ask kinds unless the pipeline turned them off. */
export function gateWaits(gate: GateSpec | null, alwaysAsk: boolean): boolean {
  if (!gate) return false;
  return gate.kind === 'approval' || alwaysAsk;
}

export type GateCheck = 'none' | 'approved' | 'pending' | 'rejected';

/** What a step's gate says right now. An approval given before a restart still counts. */
export function gateCheck(stepId: string, gate: GateSpec | null, alwaysAsk: boolean, gates: readonly GateRecord[]): GateCheck {
  if (!gateWaits(gate, alwaysAsk)) return 'none';
  const record = gates.find((item) => item.stepId === stepId);
  if (!record) return 'pending';
  return record.state === 'pending' ? 'pending' : record.state;
}

/** Reads the agent's closing `RESULT:` line. The last one wins; null when there is none. */
export function parseResultLine(text: string): { ok: boolean; summary: string } | null {
  const atLineStart = [...text.matchAll(/^\s*\**RESULT\**\s*:\s*\**\s*(ok|failed)\**\b[\s*]*[-–—:]?\s*(.*)$/gim)];
  // Some agents glue their last message to the one before it ("…draft.md`.RESULT: ok - …").
  const matches =
    atLineStart.length > 0 ? atLineStart : [...text.matchAll(/\bRESULT\**\s*:\s*\**\s*(ok|failed)\**\b[\s*]*[-–—:]?\s*(.*)$/gim)];
  const last = matches.at(-1);
  if (!last) return null;
  return { ok: last[1]!.toLowerCase() === 'ok', summary: (last[2] ?? '').trim().replace(/\*+$/, '').trim() };
}
