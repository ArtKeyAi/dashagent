import { ALWAYS_ASK_KINDS, isAlwaysAskKind, type GateKind, type GateSpec } from '@dashagent/types';
import type { Suite, SuiteScript, SuiteStep } from '../load';

/**
 * Gates follow subagents and scripts, not positions (M5b D8). A gate declared anywhere for a subagent or script (its
 * `agents:` or `scripts:` entry, or any step that runs it, in any workflow) applies wherever it runs. When several
 * apply, the strictest wins.
 */

export type GateTarget = { kind: 'agent'; name: string } | { kind: 'script'; ref: string };

/** The always-ask kinds: they wait unless the suite turns always-ask off, and a dashboard can't decide them. */
export const ALWAYS_ASK = ALWAYS_ASK_KINDS;
export const isAlwaysAsk = isAlwaysAskKind;

const SEVERITY: Record<GateKind, number> = { approval: 0, delete: 1, publish: 2, send: 3, money: 4 };

/** A declared script by its name, or by the path it runs. */
export function scriptOf(suite: Pick<Suite, 'scripts'>, ref: string): SuiteScript | null {
  const path = ref.replaceAll('\\', '/');
  return suite.scripts.find((script) => script.name === ref || script.path === path) ?? null;
}

/** A target's stable name: `agent:<name>`, or `script:<declared name>` (else `script:<path>`). */
export function targetKey(suite: Pick<Suite, 'scripts'>, target: GateTarget): string {
  if (target.kind === 'agent') return `agent:${target.name}`;
  return `script:${scriptOf(suite, target.ref)?.name ?? target.ref.replaceAll('\\', '/')}`;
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

/**
 * Every declared step of every workflow, turned off ones included (M6), so switching a gated step off never loosens
 * its gate. The top-level steps are the default workflow's.
 */
export function everyStep(suite: Pick<Suite, 'allSteps' | 'workflows'>): SuiteStep[] {
  const steps: SuiteStep[] = [...suite.allSteps];
  for (const workflow of suite.workflows) {
    for (const step of workflow.allSteps) if (!steps.includes(step)) steps.push(step);
  }
  return steps;
}

/** The gate that holds before this subagent or script runs, wherever it runs. */
export function gateFor(suite: Pick<Suite, 'allSteps' | 'workflows' | 'agentPolicies' | 'scripts'>, target: GateTarget): GateSpec | null {
  if (target.kind === 'agent') {
    const policy = suite.agentPolicies.find((item) => item.agent === target.name)?.gate;
    const steps = everyStep(suite).filter((step) => !step.script && step.agent === target.name).map((step) => step.gate);
    return mergeGates([policy, ...steps]);
  }
  const key = targetKey(suite, target);
  const declared = scriptOf(suite, target.ref)?.gate;
  const steps = everyStep(suite)
    .filter((step) => step.script && targetKey(suite, { kind: 'script', ref: step.script.ref }) === key)
    .map((step) => step.gate);
  return mergeGates([declared, ...steps]);
}

/** Whether a gate makes the run wait: `approval` always; the always-ask kinds unless the suite turned them off. */
export function gateHolds(gate: GateSpec | null, alwaysAsk: boolean): boolean {
  return !!gate && (gate.kind === 'approval' || alwaysAsk);
}
