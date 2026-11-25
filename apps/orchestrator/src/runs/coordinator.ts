import { gateWaits, WINDOWS_RESERVED, type GateRecord, type Pipeline, type PipelineStep, type RunRecord, type StepResult } from '@dashagent/pipeline';
import { GateKind, type GateSpec } from '@dashagent/types';
import { z } from 'zod';
import { inputSchema, type BridgeTool } from '../bridge';
import { ORCHESTRATOR_ID } from './kit';
import { waitUpTo } from './reentry';

/**
 * The coordinator's two bridge tools (M3 "Runs"). Agents give up on a tool call after 3 to 5 minutes, so each tool
 * answers within `waitMs` and otherwise says "still waiting, call again"; the next call re-attaches to the same
 * step or gate. `ask_approval` is shared with M5b's orchestrator.
 */

/** How a step ended. `text` is the agent's whole reply (a subagent's turn returns it to the orchestrator). */
export type StepOutcome = { result: StepResult; text?: string } | 'stopped' | 'rejected';
export type GateDecision = 'approved' | 'rejected' | 'stopped';

export interface CoordinatorDeps {
  pipeline: Pipeline;
  record: RunRecord;
  results(): ReadonlyMap<string, StepResult>;
  /** The step's run while it is going. */
  inFlight(stepId: string): Promise<StepOutcome> | undefined;
  /** Adds the step to the plan and runs it in the background, after any step already going. */
  startStep(step: PipelineStep, instructions: string | null): Promise<StepOutcome>;
  /** Waits for a pending gate; a second wait on the same gate shares the first. */
  waitForGate(stepId: string): Promise<GateDecision>;
  addGate(gate: GateRecord): void;
  /** True while the step waits at its gate. */
  atGate(stepId: string): boolean;
  waitMs: number;
}

const RunStepArgs = z.object({
  agent: z.string().min(1).describe("The step agent's name, from the list of step agents."),
  instructions: z.string().max(20_000).optional().describe('Extra instructions for this step, if it needs any.'),
  again: z.boolean().optional().describe('Run the step once more even though it already ran in this run.'),
});

const AskApprovalArgs = z.object({
  title: z.string().min(1).max(200).describe('What needs approval, in a few words.'),
  kind: GateKind.describe('approval, money, publish, send or delete.'),
  cost: z
    .object({ amount: z.number().nonnegative(), currency: z.string().regex(/^[A-Z]{3}$/) })
    .optional()
    .describe('What it costs, if known.'),
});

const stepReport = (stepId: string, result: StepResult) => ({
  status: result.ok ? 'ok' : 'failed',
  stepId,
  summary: result.summary,
  error: result.error,
  outputs: result.outputs,
});

const gateReport = (gate: GateRecord) => ({
  status: gate.state,
  comment: gate.comment,
  message: gate.state === 'approved' ? 'Approved: go ahead.' : "Rejected: don't do it.",
});

/**
 * A step for an agent the coordinator or orchestrator runs. Its tier, locks and outputs come from `pipeline.yaml`: the
 * agent's `agents:` policy, else a step that uses it. Its gate is resolved when it runs (`runStep`, pinned).
 */
export function coordinatorStep(pipeline: Pipeline, agent: string, id: string): PipelineStep {
  const declared = pipeline.steps.find((step) => step.agent === agent && !step.script);
  const policy = pipeline.agentPolicies.find((item) => item.agent === agent);
  const file = pipeline.agents.find((candidate) => candidate.name === agent);
  return {
    id,
    agent,
    script: null,
    tier: policy?.tier ?? declared?.tier ?? file?.tier ?? 'standard',
    gate: declared?.gate ?? null,
    outputs: declared?.outputs ?? [],
    locks: [...new Set([...(policy?.locks ?? []), ...(declared?.locks ?? [])])],
    spec: declared?.spec ?? '',
  };
}

/** The next step id for an agent in this run: `<agent>`, then `<agent>-2`… Ids name result files, so case doesn't count. */
export function nextStepId(record: RunRecord, agent: string): string {
  const taken = new Set([...record.plan.map((step) => step.id.toLowerCase()), ORCHESTRATOR_ID, 'coordinator']);
  let n = 1;
  let id = agent;
  while (taken.has(id.toLowerCase()) || WINDOWS_RESERVED.test(id)) id = `${agent}-${++n}`;
  return id;
}

/** `ask_approval`: a gate for an action the pipeline declares no gate for. Asking again after a resume gets the same answer. */
export function askApprovalTool(deps: Pick<CoordinatorDeps, 'record' | 'waitForGate' | 'addGate' | 'waitMs'>): BridgeTool {
  const { record } = deps;
  return {
    name: 'ask_approval',
    description:
      'Asks the user to approve an action the pipeline has no gate for. If it answers that it is still waiting, call it again with the same title and kind.',
    inputSchema: inputSchema(AskApprovalArgs),
    async run(args, signal) {
      const { title, kind, cost } = AskApprovalArgs.parse(args);
      const spec: GateSpec = { kind, label: title, cost: cost ? { ...cost, per: null } : null };
      if (!gateWaits(spec, record.alwaysAsk)) return { status: 'approved', message: "This pipeline doesn't ask for this kind of action: go ahead." };

      // A resumed coordinator asking again gets the earlier decision.
      let gate = [...record.gates].reverse().find((item) => item.stepId.startsWith('approval-') && item.spec.label === title && item.spec.kind === kind);
      if (!gate) {
        const numbers = record.gates.map((item) => Number(/^approval-(\d+)$/.exec(item.stepId)?.[1] ?? 0));
        gate = {
          stepId: `approval-${Math.max(0, ...numbers) + 1}`,
          spec,
          state: 'pending',
          comment: null,
          decidedAt: null,
        };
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

export function coordinatorTools(deps: CoordinatorDeps): BridgeTool[] {
  const { pipeline, record } = deps;
  const stepAgents = pipeline.agents.filter((agent) => agent.name !== pipeline.coordinator).map((agent) => agent.name);
  /** Steps last answered "still running/waiting": the next call reports how they ended, even a failure. */
  const owed = new Set<string>();

  const runStep: BridgeTool = {
    name: 'run_step',
    description:
      'Runs one step of the pipeline as a fresh agent and returns its result. If it answers that the step is still running or waiting, call it again with the same agent.',
    inputSchema: inputSchema(RunStepArgs),
    async run(args, signal) {
      const { agent, instructions, again } = RunStepArgs.parse(args);
      if (!stepAgents.includes(agent)) throw new Error(`There is no step agent "${agent}". Use one of: ${stepAgents.join(', ')}.`);

      const ids = record.plan.filter((step) => step.agent === agent).map((step) => step.id);
      const last = ids.at(-1);
      let stepId = last;
      let running = last ? deps.inFlight(last) : undefined;
      if (!running) {
        const saved = last ? deps.results().get(last) : undefined;
        if (last && saved && owed.delete(last)) return stepReport(last, saved);
        if (last && saved?.ok && !again) return stepReport(last, saved);
        // A new step, or the last one again when it failed or never finished.
        if (!last || (saved?.ok && again)) stepId = nextStepId(record, agent);
        running = deps.startStep(coordinatorStep(pipeline, agent, stepId as string), instructions?.trim() || null);
      }

      const outcome = await waitUpTo(running, deps.waitMs, signal);
      if (outcome === 'timeout') {
        owed.add(stepId as string);
        const waiting = deps.atGate(stepId as string);
        return {
          status: waiting ? 'waiting' : 'running',
          stepId,
          message: `${waiting ? 'Still waiting for the user to approve this step' : 'Still running'}. Call run_step again with the same agent to keep waiting.`,
        };
      }
      owed.delete(stepId as string);
      if (outcome === 'stopped') return { status: 'stopped', stepId, message: 'The run was stopped.' };
      if (outcome === 'rejected') return { status: 'rejected', stepId, message: "The user rejected this step. Don't run it." };
      return stepReport(stepId as string, outcome.result);
    },
  };

  return [runStep, askApprovalTool(deps)];
}
