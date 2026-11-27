import { Role, type AgentId, type AgentInfo, type ModelsState, type ModelTarget, type RouteInfo, type Tier } from '@dashagent/types';
import type { Registry } from '../agents/registry';
import type { Emit, HandlerGroup } from '../handlers';
import { detectionOf } from '../runs/kit';
import type { SettingsStore } from '../settings';

/**
 * Routing (M6b "Smart model choosing"): the one place that decides which agent and model run a piece of work. Every
 * session start goes through it. For now it does what the app did before: the agent asked for, else the default
 * agent, and the model of the work's tier on that agent.
 */

export type WorkKind =
  | 'step'
  | 'subagent'
  | 'orchestrator'
  | 'coordinator'
  | 'task'
  | 'create'
  | 'dashboard'
  | 'parameters'
  | 'suggestion'
  | 'rule'
  | 'consolidate'
  | 'import'
  | 'chat'
  | 'test';

/** A piece of work to route. */
export interface Work {
  kind: WorkKind;
  /** The tier it asks for: the strength floor once routing is smart. */
  tier: Tier;
  /** Declared or inferred; `DEFAULT_ROLE` by kind otherwise. */
  role?: Role | null;
  /** The pipeline's `model:` hint. */
  modelHint?: string | null;
  pipelineId?: string | null;
  /** The agent asked for: the request's, or the pipeline's agent setting. */
  wanted?: AgentId | null;
  /** Who asked for `wanted`; the request when unset. */
  wantedBy?: 'request' | 'pipeline';
  /** A model the user picked for this job: used as is. */
  model?: string | null;
  /** The step or subagent, for its own pin. */
  target?: ModelTarget;
}

export const DEFAULT_ROLE: Record<WorkKind, Role> = {
  step: 'general',
  subagent: 'general',
  orchestrator: 'general',
  coordinator: 'general',
  task: 'general',
  create: 'code',
  dashboard: 'code',
  parameters: 'writing',
  suggestion: 'code',
  rule: 'extraction',
  consolidate: 'writing',
  import: 'writing',
  chat: 'general',
  test: 'general',
};

/** Work that may leave its agent near a limit. A chat stays on its agent, an import on the one you chose, a test on the one tested. */
export const MOVABLE: Record<WorkKind, boolean> = {
  step: true,
  subagent: true,
  orchestrator: true,
  coordinator: true,
  task: true,
  create: true,
  dashboard: true,
  parameters: true,
  suggestion: true,
  rule: true,
  consolidate: true,
  import: false,
  chat: false,
  test: false,
};

/** What `models.get` shows as each role's automatic pick: today's kind and tier for that kind of work. */
const ROLE_WORK: Record<Role, Pick<Work, 'kind' | 'tier'>> = {
  code: { kind: 'dashboard', tier: 'standard' },
  writing: { kind: 'consolidate', tier: 'strong' },
  extraction: { kind: 'rule', tier: 'fast' },
  summary: { kind: 'step', tier: 'fast' },
  general: { kind: 'chat', tier: 'standard' },
};

export const NOT_BUILT = 'Not built yet (M6b task 4b).';

export type ModelsMethods = 'models.get' | 'models.set' | 'models.setPaidFallback' | 'models.move' | 'models.preview' | 'pipelines.setModelPin';

export interface Routing {
  /** Picks the agent (the one asked for, else the default) and checks it is installed and signed in, then its model. */
  pick(work: Work): Promise<RouteInfo>;
  /** The model for work on an agent already fixed (a run's, the chat's, a test's). Never throws. */
  on(agentId: AgentId, work: Work): RouteInfo;
  /** Runs a session on the route. `run` must start everything agent-specific from the route it is given. */
  session<T>(work: Work, route: RouteInfo, run: (route: RouteInfo) => Promise<T>): Promise<T>;
  handlers: HandlerGroup<ModelsMethods>;
}

export interface RoutingDeps {
  registry: Registry;
  settings: SettingsStore;
  dataDir: string;
  emit: Emit;
  now?: () => number;
}

export function createRouting({ registry, now = Date.now }: RoutingDeps): Routing {
  function agentInfo(agentId: AgentId): AgentInfo | null {
    try {
      return registry.info(agentId);
    } catch {
      return null;
    }
  }

  function tierModel(agentId: AgentId, tier: Tier): string | null {
    try {
      return registry.tiers(agentId)?.[tier] ?? null;
    } catch {
      return null;
    }
  }

  function on(agentId: AgentId, work: Work): RouteInfo {
    const model = work.model ?? tierModel(agentId, work.tier);
    const agent = agentInfo(agentId);
    const modelLabel = model ? (agent?.models?.find((item) => item.id === model)?.label ?? model) : `${agent?.name ?? agentId}'s default model`;
    const reason = !work.wanted ? 'your default agent' : work.wantedBy === 'pipeline' ? "this pipeline's agent" : 'the agent you chose';
    return { agentId, model, modelLabel, role: work.role ?? DEFAULT_ROLE[work.kind], reason, movedFrom: null, pinned: !!work.model };
  }

  async function pick(work: Work): Promise<RouteInfo> {
    let agentId = work.wanted ?? registry.defaultAgent();
    if (!agentId) {
      await registry.list();
      agentId = registry.defaultAgent();
    }
    if (!agentId) throw new Error(`No agent is ready${work.kind === 'import' ? ' to import' : ''}. Install one and sign in on the Agents page.`);
    await detectionOf(registry, agentId);
    const agent = registry.info(agentId);
    if (agent.auth.state === 'signedOut') throw new Error(`${agent.name} isn't signed in.`);
    return on(agentId, work);
  }

  function month(): string {
    const date = new Date(now());
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
  }

  const notBuilt = (): never => {
    throw new Error(NOT_BUILT);
  };

  return {
    pick,
    on,
    session: (_work, route, run) => run(route),
    handlers: {
      async 'models.get'(): Promise<ModelsState> {
        await registry.list();
        const agentId = registry.defaultAgent();
        return {
          roles: Role.options.map((role) => ({ role, auto: agentId ? on(agentId, { ...ROLE_WORK[role], role }) : null, pick: null })),
          paidFallback: { on: false, capUsd: 5, spentUsd: 0, month: month() },
          nudges: [],
          moves: [],
          limited: [],
        };
      },
      'models.set': notBuilt,
      'models.setPaidFallback': notBuilt,
      'models.move': notBuilt,
      'models.preview': notBuilt,
      'pipelines.setModelPin': notBuilt,
    },
  };
}
