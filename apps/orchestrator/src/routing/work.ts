import { guessReason, guessRole, inferRole, ROLE_WORDS } from '@dashagent/agents';
import type { Suite, Workflow } from '@dashagent/suite';
import type { AgentId, ModelTarget, PermissionMode, Role, Tier } from '@dashagent/types';
import { DEFAULT_ROLE, type Work } from './types';

/**
 * What a subagent's turn, a run's orchestrator or a solo run asks of routing (M6b). Runs and `models.preview` both
 * build their work here, so the preview shows what a run picks. M6d: a run's orchestrator (and a solo run, the
 * orchestrator alone) has its own pin target, `{ kind: 'orchestrator' }`; step pins are gone.
 */

/** The orchestrator's pin target. */
export const ORCHESTRATOR_TARGET: ModelTarget = { kind: 'orchestrator' };

/** The subagent a target runs; null for the orchestrator. */
export const agentOf = (_suite: Suite, target: ModelTarget): string | null => (target.kind === 'agent' ? target.agent : null);

/**
 * The tier a subagent declares (its `agents:` policy's, else its agent file's), or null: only a declared tier is the
 * strength floor.
 */
export function declaredTier(suite: Suite, target: ModelTarget): Tier | null {
  const agent = agentOf(suite, target);
  const policy = suite.agentPolicies.find((item) => item.agent === agent);
  const file = suite.agents.find((item) => item.name === agent);
  return policy?.tier ?? file?.tier ?? null;
}

/** What a subagent declares for routing: its policy's, then its file's. */
function declaredFor(suite: Suite, agent: string | null): { role: Role | null; hint: string | null } {
  const policy = suite.agentPolicies.find((item) => item.agent === agent);
  const file = suite.agents.find((item) => item.name === agent);
  return { role: policy?.role ?? file?.role ?? null, hint: policy?.model ?? file?.model ?? null };
}

/** The role a target declares: its subagent's `agents:` policy, then the agent file's front matter. Null when none does. */
export const declaredRole = (suite: Suite, target: ModelTarget): Role | null => declaredFor(suite, agentOf(suite, target)).role;

/** The `model:` hint a target carries: its policy's, else its agent file's. */
export const declaredHint = (suite: Suite, target: ModelTarget): string | null => declaredFor(suite, agentOf(suite, target)).hint;

/** An agent's role when nothing declares one: from its name, then its description. */
const inferredFor = (suite: Suite, agent: string): Role =>
  inferRole({ name: agent, description: suite.agents.find((item) => item.name === agent)?.description ?? null });

/** The role of a target or a piece of work: declared, else inferred from its name and description, else the kind's. */
export function roleOf(work: Work, suite: Suite | null): Role {
  if (work.role) return work.role;
  if (suite && work.target) {
    const agent = agentOf(suite, work.target);
    const declared = declaredFor(suite, agent).role;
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
    const declared = declaredFor(suite, agent).role;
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

/** One subagent's turn, wherever it runs: its policy's or its file's tier, role and hint. */
export function subagentWork(options: Base & { agent: string }): Work {
  const { suite, agent } = options;
  const target: ModelTarget = { kind: 'agent', agent };
  return { ...base(options), kind: 'subagent', tier: declaredTier(suite, target), target };
}

/**
 * A workflow's orchestrator, or a task's with subagents: named by its title and instruction for the role. It runs on
 * the standard floor unless the workflow or task declares a tier (M6d measurement: a medium model coordinates fine).
 */
export function orchestratorWork(options: Base & { workflow: Workflow | null; title: string; instruction: string; tier: Tier | null }): Work {
  const { workflow } = options;
  return {
    ...base(options),
    kind: 'orchestrator',
    tier: options.tier ?? 'standard',
    target: ORCHESTRATOR_TARGET,
    modelHint: workflow?.model ?? null,
    about: { name: options.title, description: workflow?.description ?? null, instruction: options.instruction },
  };
}

/** A solo run (a task, or a workflow with no subagents): the orchestrator alone. Its title and instruction tell its role. */
export function taskWork(options: Base & { title: string; instruction: string; tier: Tier | null }): Work {
  return { ...base(options), kind: 'task', tier: options.tier, target: ORCHESTRATOR_TARGET, about: { name: options.title, instruction: options.instruction } };
}
