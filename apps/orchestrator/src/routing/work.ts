import { guessReason, guessRole, inferRole, ROLE_WORDS } from '@dashagent/agents';
import type { Pipeline, PipelineStep, Workflow } from '@dashagent/pipeline';
import type { AgentId, ModelTarget, PermissionMode, Role, Tier } from '@dashagent/types';
import { DEFAULT_ROLE, type Work } from './types';

/**
 * What a step, a subagent's turn or a run's orchestrator asks of routing (M6b). Runs, their estimates and
 * `models.preview` all build their work here, so the preview shows what a run picks.
 */

const declaredOf = (spec: string): { tier?: unknown; role?: unknown; model?: unknown } => {
  try {
    const parsed: unknown = JSON.parse(spec || '{}');
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};
const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);

/**
 * The tier a step or subagent declares (the step's own, its `agents:` policy's, its agent file's), or null. The loader
 * fills an undeclared step with the default tier, which isn't a hint: only a declared one is the strength floor.
 */
export function declaredTier(pipeline: Pipeline, target: ModelTarget, step?: PipelineStep): Tier | null {
  const agent = target.kind === 'agent' ? target.agent : (step?.agent ?? null);
  const policy = pipeline.agentPolicies.find((item) => item.agent === agent);
  const file = pipeline.agents.find((item) => item.name === agent);
  const own = text(declaredOf(step?.spec ?? '').tier) as Tier | null;
  return target.kind === 'agent' ? (policy?.tier ?? own ?? file?.tier ?? null) : (own ?? policy?.tier ?? file?.tier ?? null);
}

/** The step (or a step running the agent) a target names, in its workflow. */
export function stepOf(pipeline: Pipeline, target: ModelTarget): PipelineStep | null {
  if (target.kind === 'agent') return null;
  const workflow = pipeline.workflows.find((item) => item.id === target.workflow);
  return workflow?.allSteps.find((item) => item.id === target.step) ?? pipeline.allSteps.find((item) => item.id === target.step) ?? null;
}

/** The subagent a target runs. */
export const agentOf = (pipeline: Pipeline, target: ModelTarget): string | null => (target.kind === 'agent' ? target.agent : (stepOf(pipeline, target)?.agent ?? null));

/** What a step (or a subagent, with no step) declares for routing: its own keys, then its policy's, then its file's. */
function declaredFor(pipeline: Pipeline, agent: string | null, step: PipelineStep | null): { role: Role | null; hint: string | null } {
  const policy = pipeline.agentPolicies.find((item) => item.agent === agent);
  const file = pipeline.agents.find((item) => item.name === agent);
  const own = declaredOf(step?.spec ?? '');
  return {
    role: (text(own.role) as Role | null) ?? policy?.role ?? file?.role ?? null,
    hint: text(own.model) ?? policy?.model ?? file?.model ?? null,
  };
}

/**
 * The role a target declares: the step's own `role:`, then its subagent's `agents:` policy, then the agent file's
 * front matter. Null when none does.
 */
export const declaredRole = (pipeline: Pipeline, target: ModelTarget): Role | null =>
  declaredFor(pipeline, agentOf(pipeline, target), stepOf(pipeline, target)).role;

/** The `model:` hint a target carries: the step's own, else its policy's, else its agent file's. */
export const declaredHint = (pipeline: Pipeline, target: ModelTarget): string | null =>
  declaredFor(pipeline, agentOf(pipeline, target), stepOf(pipeline, target)).hint;

/** An agent's role when nothing declares one: from its name, then its description. */
const inferredFor = (pipeline: Pipeline, agent: string): Role =>
  inferRole({ name: agent, description: pipeline.agents.find((item) => item.name === agent)?.description ?? null });

/** A step's role and hint as the editor shows them (`StepInfo.role` and `model`). */
export function stepRouting(pipeline: Pipeline, step: PipelineStep): { role: Role; model: string | null } {
  const { role, hint } = declaredFor(pipeline, step.agent, step);
  return { role: role ?? inferredFor(pipeline, step.agent), model: hint };
}

/** The role of a target or a piece of work: declared, else inferred from its name and description, else the kind's. */
export function roleOf(work: Work, pipeline: Pipeline | null): Role {
  if (work.role) return work.role;
  if (pipeline && work.target) {
    const agent = agentOf(pipeline, work.target);
    const declared = declaredFor(pipeline, agent, stepOf(pipeline, work.target)).role;
    if (declared) return declared;
    if (agent) return inferredFor(pipeline, agent);
  }
  if (work.about) return inferRole(work.about);
  return DEFAULT_ROLE[work.kind];
}

/**
 * Why a piece of work got its kind of work, for the run details' reason: declared in the pipeline, or the word in its
 * name or description that decided it. Null when the caller set the role for its kind (a dashboard edit is UI code).
 */
export function roleReason(work: Work, pipeline: Pipeline | null): string | null {
  if (work.role) return null;
  if (pipeline && work.target) {
    const agent = agentOf(pipeline, work.target);
    const declared = declaredFor(pipeline, agent, stepOf(pipeline, work.target)).role;
    if (declared) return `${ROLE_WORDS[declared]}, as the pipeline declares`;
    if (agent) return guessReason(guessRole({ name: agent, description: pipeline.agents.find((item) => item.name === agent)?.description ?? null }));
  }
  if (work.about) return guessReason(guessRole(work.about));
  return null;
}

interface Base {
  pipeline: Pipeline;
  pipelineId: string;
  /** The pipeline's agent setting: null runs on the default agent. */
  agentId: AgentId | null;
  mode?: PermissionMode;
}

const base = ({ pipeline, pipelineId, agentId, mode }: Base) => ({
  pipelineId,
  pipeline,
  wanted: agentId,
  wantedBy: 'pipeline' as const,
  ...(mode ? { mode } : {}),
});

/** A step of a workflow (`default` for the top-level steps), or one subagent's turn in an orchestrator or coordinator. */
export function stepWork(options: Base & { step: PipelineStep; workflow: string | null; subagent?: boolean }): Work {
  const { pipeline, step } = options;
  if (options.subagent) return subagentWork({ ...options, agent: step.agent });
  const target: ModelTarget = { kind: 'step', workflow: options.workflow ?? 'default', step: step.id };
  return { ...base(options), kind: 'step', tier: declaredTier(pipeline, target, step), target };
}

/** One subagent's turn, wherever it runs: its policy's, a top-level step's or its file's tier, role and hint. */
export function subagentWork(options: Base & { agent: string }): Work {
  const { pipeline, agent } = options;
  const target: ModelTarget = { kind: 'agent', agent };
  const declared = pipeline.steps.find((step) => step.agent === agent && !step.script);
  return { ...base(options), kind: 'subagent', tier: declaredTier(pipeline, target, declared), target };
}

/** A free workflow's orchestrator, or a task's with subagents: named by its title and instruction for the role. */
export function orchestratorWork(options: Base & { workflow: Workflow | null; title: string; instruction: string; tier: Tier | null }): Work {
  const { workflow } = options;
  return {
    ...base(options),
    kind: 'orchestrator',
    tier: options.tier,
    modelHint: workflow?.model ?? null,
    about: { name: options.title, description: workflow?.description ?? null, instruction: options.instruction },
  };
}

/** M3's coordinator, run by its lead agent (or `AGENTS.md`). */
export function coordinatorWork(options: Base): Work {
  const { pipeline } = options;
  const lead = pipeline.agents.find((agent) => agent.name === pipeline.coordinator);
  return {
    ...base(options),
    kind: 'coordinator',
    tier: lead?.tier ?? null,
    modelHint: lead?.model ?? null,
    about: lead ? { name: lead.name, description: lead.description } : undefined,
  };
}

/** A one-step task: its title and instruction tell its role. */
export function taskWork(options: Base & { title: string; instruction: string; tier: Tier | null }): Work {
  return { ...base(options), kind: 'task', tier: options.tier, about: { name: options.title, instruction: options.instruction } };
}
