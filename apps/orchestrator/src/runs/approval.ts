import { WINDOWS_RESERVED, type GateRecord, type RunRecord } from '@dashagent/suite';
import { GateKind, type GateSpec } from '@dashagent/types';
import { z } from 'zod';
import { inputSchema, type BridgeTool } from '../bridge';
import { ORCHESTRATOR_ID, type GateDecision } from './kit';
import { waitUpTo } from './reentry';

/**
 * `ask_approval` (M3, kept for the orchestrator): a gate for an action the suite declares no gate for. Agents give up
 * on a tool call after 3 to 5 minutes, so it answers within `waitMs` and otherwise says "still waiting, call again";
 * the next call re-attaches to the same gate.
 */

export interface ApprovalDeps {
  record: RunRecord;
  /** Waits for a pending gate; a second wait on the same gate shares the first. */
  waitForGate(gateId: string): Promise<GateDecision>;
  addGate(gate: GateRecord): void;
  waitMs: number;
}

const AskApprovalArgs = z.object({
  title: z.string().min(1).max(200).describe('What needs approval, in a few words.'),
  kind: GateKind.describe('approval, money, publish, send or delete.'),
  cost: z
    .object({ amount: z.number().nonnegative(), currency: z.string().regex(/^[A-Z]{3}$/) })
    .optional()
    .describe('What it costs, if known.'),
});

const gateReport = (gate: GateRecord) => ({
  status: gate.state,
  comment: gate.comment,
  message: gate.state === 'approved' ? 'Approved: go ahead.' : "Rejected: don't do it.",
});

/** The next turn id for a subagent in this run: `<agent>`, then `<agent>-2`… Ids name result files, so case doesn't count. */
export function nextStepId(record: RunRecord, agent: string): string {
  const taken = new Set([...record.plan.map((step) => step.id.toLowerCase()), ORCHESTRATOR_ID]);
  let n = 1;
  let id = agent;
  while (taken.has(id.toLowerCase()) || WINDOWS_RESERVED.test(id)) id = `${agent}-${++n}`;
  return id;
}

/** `ask_approval`: asking again after a resume gets the same answer. */
export function askApprovalTool(deps: ApprovalDeps): BridgeTool {
  const { record } = deps;
  return {
    name: 'ask_approval',
    description:
      'Asks the user to approve an action the suite has no gate for. If it answers that it is still waiting, call it again with the same title and kind.',
    inputSchema: inputSchema(AskApprovalArgs),
    async run(args, signal) {
      const { title, kind, cost } = AskApprovalArgs.parse(args);
      const spec: GateSpec = { kind, label: title, cost: cost ? { ...cost, per: null } : null };

      // A resumed orchestrator asking again gets the earlier decision.
      let gate = [...record.gates].reverse().find((item) => item.stepId.startsWith('approval-') && item.spec.label === title && item.spec.kind === kind);
      if (!gate) {
        const numbers = record.gates.map((item) => Number(/^approval-(\d+)$/.exec(item.stepId)?.[1] ?? 0));
        gate = { stepId: `approval-${Math.max(0, ...numbers) + 1}`, spec, state: 'pending', comment: null, decidedAt: null };
        deps.addGate(gate);
      }
      if (gate.state !== 'pending') return gateReport(gate);

      const decision = await waitUpTo(deps.waitForGate(gate.stepId), deps.waitMs, signal);
      if (decision === 'timeout') {
        return { status: 'waiting', message: 'Still waiting for the user. Call ask_approval again with the same title and kind.' };
      }
      if (decision === 'stopped') return { status: 'stopped', message: 'The run was stopped.' };
      return gateReport(gate);
    },
  };
}
