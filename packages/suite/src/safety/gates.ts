import { ALWAYS_ASK_KINDS, isAlwaysAskKind, type GateKind, type GateSpec } from '@dashagent/types';
import type { Suite } from '../load';

/**
 * Gates follow subagents and actions, not positions (M5b D8, M6d). A subagent's gate is its `agents:` entry's; an
 * action's is its own. Either applies wherever it runs.
 */

export type GateTarget = { kind: 'agent'; name: string } | { kind: 'action'; name: string };

/** The always-ask kinds: a dashboard can't decide them. */
export const ALWAYS_ASK = ALWAYS_ASK_KINDS;
export const isAlwaysAsk = isAlwaysAskKind;

const SEVERITY: Record<GateKind, number> = { approval: 0, delete: 1, publish: 2, send: 3, money: 4 };

/** A declared action by its name. */
export function actionOf(suite: Pick<Suite, 'actions'>, name: string): Suite['actions'][number] | null {
  return suite.actions.find((action) => action.name === name) ?? null;
}

/** A target's stable name: `agent:<name>` or `action:<name>`. */
export function targetKey(target: GateTarget): string {
  return `${target.kind}:${target.name}`;
}

/** One gate from several: the strictest kind, every label, and the largest cost in the first cost's currency. */
export function mergeGates(gates: Array<GateSpec | null | undefined>): GateSpec | null {
  const present = gates.filter((gate): gate is GateSpec => !!gate);
  if (present.length === 0) return null;
  if (present.length === 1) return present[0]!;
  const kind = present.reduce((strictest, gate) => (SEVERITY[gate.kind] > SEVERITY[strictest] ? gate.kind : strictest), present[0]!.kind);
  const labels = [...new Set(present.map((gate) => gate.label).filter((label): label is string => !!label))];
  const costs = present.map((gate) => gate.cost).filter((cost) => cost !== null);
  const currency = costs[0]?.currency;
  const cost = costs.filter((item) => item.currency === currency).reduce<GateSpec['cost']>((max, item) => (!max || item.amount > max.amount ? item : max), null);
  return { kind, label: labels.length > 0 ? labels.join('; ') : null, cost };
}

/** The gate that holds before this subagent or action runs, wherever it runs. */
export function gateFor(suite: Pick<Suite, 'agentPolicies' | 'actions'>, target: GateTarget): GateSpec | null {
  if (target.kind === 'agent') return suite.agentPolicies.find((item) => item.agent === target.name)?.gate ?? null;
  return actionOf(suite, target.name)?.gate ?? null;
}
