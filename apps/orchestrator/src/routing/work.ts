import { guessReason, guessRole, inferRole, ROLE_WORDS } from '@dashagent/agents';
import type { Suite, SuiteStep, Workflow } from '@dashagent/suite';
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
export function declaredTier(suite: Suite, target: ModelTarget, step?: SuiteStep): Tier | null {
  const agent = target.kind === 'agent' ? target.agent : (step?.agent ?? null);
  const policy = suite.agentPolicies.find((item) => item.agent === agent);
  const file = suite.agents.find((item) => item.name === agent);
  const own = text(declaredOf(step?.spec ?? '').tier) as Tier | null;
  return target.kind === 'agent' ? (policy?.tier ?? own ?? file?.tier ?? null) : (own ?? policy?.tier ?? file?.tier ?? null);
}

/** The step (or a step running the agent) a target names, in its workflow. */
export function stepOf(suite: Suite, target: ModelTarget): SuiteStep | null {
  if (target.kind === 'agent') return null;
  const workflow = suite.workflows.find((item) => item.id === target.workflow);
  return workflow?.allSteps.find((item) => item.id === target.step) ?? suite.allSteps.find((item) => item.id === target.step) ?? null;
}

/** The subagent a target runs. */
export const agentOf = (suite: Suite, target: ModelTarget): string | null => (target.kind === 'agent' ? target.agent : (stepOf(suite, target)?.agent ?? null));

/** What a step (or a subagent, with no step) declares for routing: its own keys, then its policy's, then its file's. */
function declaredFor(suite: Suite, agent: string | null, step: SuiteStep | null): { role: Role | null; hint: string | null } {
  const policy = suite.agentPolicies.find((item) => item.agent === agent);
  const file = suite.agents.find((item) => item.name === agent);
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
export const declaredRole = (suite: Suite, target: ModelTarget): Role | null =>
  declaredFor(suite, agentOf(suite, target), stepOf(suite, target)).role;

/** The `model:` hint a target carries: the step's own, else its policy's, else its agent file's. */
export const declaredHint = (suite: Suite, target: ModelTarget): string | null =>
  declaredFor(suite, agentOf(suite, target), stepOf(suite, target)).hint;

/** An agent's role when nothing declares one: from its name, then its description. */
const inferredFor = (suite: Suite, agent: string): Role =>
  inferRole({ name: agent, description: suite.agents.find((item) => item.name === agent)?.description ?? null });

/** A step's role and hint as the editor shows them (`StepInfo.role` and `model`). */
export function stepRouting(suite: Suite, step: SuiteStep): { role: Role; model: string | null } {
  const { role, hint } = declaredFor(suite, step.agent, step);
  return { role: role ?? inferredFor(suite, step.agent), model: hint };
}

/** The role of a target or a piece of work: declared, else inferred from its name and description, else the kind's. */
export function roleOf(work: Work, suite: Suite | null): Role {
  if (work.role) return work.role;
  if (suite && work.target) {
    const agent = agentOf(suite, work.target);
    const declared = declaredFor(suite, agent, stepOf(suite, work.target)).role;
    if (declared) return declared;
    if (agent) return inferredFor(suite, agent);
  }
  if (work.about) return inferRole(work.about);
  return DEFAULT_ROLE[work.kind];
}

/**
 * Why a piece of work got its kind of work, for the run details' reason: declared in the suite, or the word in its
 * name or description that decided it. Null when the caller set the role for its kind (a dashboard edit is UI code).
 */
export function roleReason(work: Work, suite: Suite | null): string | null {
  if (work.role) return null;
  if (suite && work.target) {
    const agent = agentOf(suite, work.target);
    const declared = declaredFor(suite, agent, stepOf(suite, work.target)).role;
    if (declared) return `${ROLE_WORDS[declared]}, as the suite declares`;
    if (agent) return guessReason(guessRole({ name: agent, description: suite.agents.find((item) => item.name === agent)?.description ?? null }));
  }
  if (work.about) return guessReason(guessRole(work.about));
  return null;
}

interface Base {
  suite: Suite;
  suiteId: string;
  /** The suite's agent setting: null runs on the default agent. */
  agentId: AgentId | null;
  mode?: PermissionMode;
}

const base = ({ suite, suiteId, agentId, mode }: Base) => ({
  suiteId,
  suite,
  wanted: agentId,
  wantedBy: 'suite' as const,
  ...(mode ? { mode } : {}),
});

/** A step of a workflow (`default` for the top-level steps), or one subagent's turn in an orchestrator or coordinator. */
export function stepWork(options: Base & { step: SuiteStep; workflow: string | null; subagent?: boolean }): Work {
  const { suite, step } = options;
  if (options.subagent) return subagentWork({ ...options, agent: step.agent });
  const target: ModelTarget = { kind: 'step', workflow: options.workflow ?? 'default', step: step.id };
  return { ...base(options), kind: 'step', tier: declaredTier(suite, target, step), target };
}

/** One subagent's turn, wherever it runs: its policy's, a top-level step's or its file's tier, role and hint. */
export function subagentWork(options: Base & { agent: string }): Work {
  const { suite, agent } = options;
  const target: ModelTarget = { kind: 'agent', agent };
  const declared = suite.steps.find((step) => step.agent === agent && !step.script);
  return { ...base(options), kind: 'subagent', tier: declaredTier(suite, target, declared), target };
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
  const { suite } = options;
  const lead = suite.agents.find((agent) => agent.name === suite.coordinator);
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
