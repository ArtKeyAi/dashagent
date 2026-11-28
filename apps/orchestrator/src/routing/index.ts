import {
  AGENT_NAMES,
  billingOf,
  limitedAgents,
  NUDGE_PERCENT,
  nudgesFor,
  parseUsageLimit,
  roleDefaults,
  route,
  usedPercent,
  type RouteAgent,
  type RouteRequest,
  type UsageByAgent,
} from '@dashagent/agents';
import { loadPipeline, type Pipeline } from '@dashagent/pipeline';
import {
  Role,
  type AgentId,
  type LimitedAgent,
  type ModelPick,
  type ModelPreviewItem,
  type ModelsState,
  type ModelTarget,
  type PaidFallback,
  type RouteInfo,
  type RouteMove,
  type RouteNudge,
  type Tier,
} from '@dashagent/types';
import type { Registry } from '../agents/registry';
import type { Emit, HandlerGroup } from '../handlers';
import { detectionOf, problemText } from '../runs/kit';
import { DEFAULT_PAID, type RoutingSettings, type SettingsStore } from '../settings';
import { movedReason } from './labels';
import { pinOf, pipelineEntry, readPins, savePin } from './pins';
import { MOVABLE, RUN_KINDS, type Work } from './types';
import { agentOf, declaredHint, roleOf, roleReason, stepOf, stepWork, subagentWork } from './work';

export { DEFAULT_ROLE, MOVABLE, type Work, type WorkKind } from './types';

/**
 * Routing (M6b "Smart model choosing"): the one place that decides which agent and model run a piece of work, and why.
 * Every session start goes through it. It gathers the live state (signed-in agents and their models, plan readings,
 * limits, Moves, the user's picks, paid fallback and this month's spend) and asks the pure router (`route`).
 */

export type ModelsMethods = 'models.get' | 'models.set' | 'models.setPaidFallback' | 'models.move' | 'models.preview' | 'pipelines.setModelPin';

export interface Routing {
  /** Where the work runs: the user's pin, else the preferred agent (the one asked for, else the default) unless it can't take it. */
  pick(work: Work): Promise<RouteInfo>;
  /** The model for work on an agent already fixed (a chat's, a test's, a run's orchestrator). Never throws. */
  on(agentId: AgentId, work: Work): RouteInfo;
  /**
   * Runs a session on the route. `run` must start everything agent-specific from the route it is given. With
   * `failureOf`, a session that fails on the agent's usage limit runs once more on the fallback, when the work may move.
   */
  session<T>(work: Work, route: RouteInfo, run: (route: RouteInfo) => Promise<T>, failureOf?: (result: T) => string | null | undefined): Promise<T>;
  handlers: HandlerGroup<ModelsMethods>;
}

export interface RoutingDeps {
  registry: Registry;
  settings: SettingsStore;
  dataDir: string;
  emit: Emit;
  now?: () => number;
}

const FLOOR: Record<Tier, 1 | 2 | 3> = { fast: 1, standard: 2, strong: 3 };

/** What routing knows at one moment. */
interface Live {
  agents: RouteAgent[];
  usage: UsageByAgent;
  limited: LimitedAgent[];
  moves: RouteMove[];
  paid: PaidFallback;
}

export function createRouting({ registry, settings, dataDir, emit, now = Date.now }: RoutingDeps): Routing {
  const own = (): RoutingSettings => settings.get().routing ?? {};
  const nameOf = (agentId: AgentId): string => {
    try {
      return registry.info(agentId).name;
    } catch {
      return AGENT_NAMES[agentId];
    }
  };

  function live(): Live {
    const listed = registry.current().filter((agent) => agent.installed);
    const agents: RouteAgent[] = listed.map((agent) => ({
      id: agent.id,
      name: agent.name,
      // As before M6b, only a check that says signed out refuses an agent.
      signedIn: agent.auth.state !== 'signedOut',
      models: agent.models,
      tiers: agent.tiers,
    }));
    const usage: UsageByAgent = {};
    for (const agent of listed) usage[agent.id] = registry.limits.get(agent.id)?.windows ?? null;
    const at = now();
    const limited = limitedAgents({ usage, errors: registry.limits.errors(), now: at });
    const { on, capUsd } = own().paid ?? DEFAULT_PAID;
    const paid = { on, capUsd, spentUsd: registry.spend.spent(), month: registry.spend.month() };
    // A Move with no reset time lasts while its agent stays at 80% or more of a window.
    const moves = (own().moves ?? []).filter((move) =>
      move.until === null ? (usedPercent(usage[move.from], null) ?? 0) >= NUDGE_PERCENT : move.until > at,
    );
    return { agents, usage, limited, moves, paid };
  }

  async function pipelineFor(work: Work): Promise<Pipeline | null> {
    if (work.pipeline) return work.pipeline;
    if (!work.target || !work.pipelineId) return null;
    const entry = pipelineEntry(dataDir, work.pipelineId);
    const loaded = entry ? await loadPipeline(entry.folder).catch(() => null) : null;
    return loaded?.ok ? loaded.pipeline : null;
  }

  /**
   * The user's pick that covers the work, most specific first: the model asked for with this job, the step's or the
   * subagent's own (a subagent's applies wherever it runs), the pipeline's for the role or for all its work, then the
   * global one for the role. `only` keeps the picks on one agent (work already fixed to it).
   */
  function pinFor(work: Work, role: Role, pipeline: Pipeline | null, only?: AgentId): RouteRequest['pin'] {
    const found = ((): NonNullable<RouteRequest['pin']> | null => {
      if (work.model) {
        const agentId = only ?? work.wanted ?? registry.defaultAgent();
        return agentId ? { agentId, model: work.model, by: 'request' } : null;
      }
      if (work.pipelineId) {
        const pins = readPins(dataDir, work.pipelineId);
        const target = work.target;
        const agent = target && pipeline ? agentOf(pipeline, target) : null;
        const targeted = target ? (pinOf(pins, target) ?? (agent ? pinOf(pins, { kind: 'agent', agent }) : null)) : null;
        if (targeted) return { ...targeted, by: 'step' };
        const models = pipelineEntry(dataDir, work.pipelineId)?.settings.models;
        const chosen = models?.[role] ?? models?.all;
        if (chosen) return { ...chosen, by: 'pipeline' };
      }
      const global = own().picks?.[role];
      return global ? { ...global, by: 'global' } : null;
    })();
    return found && (!only || found.agentId === only) ? found : null;
  }

  function request(work: Work, pipeline: Pipeline | null, state: Live): RouteRequest {
    const role = roleOf(work, pipeline);
    const pin = pinFor(work, role, pipeline);
    const hooks = RUN_KINDS.has(work.kind) && (pipeline?.declares.hooks.length ?? 0) > 0;
    return {
      role,
      floor: work.tier ? FLOOR[work.tier] : 1,
      ...(work.kind === 'suggestion' ? { cap: 2 as const } : {}),
      modelHint: work.modelHint ?? (pipeline && work.target ? declaredHint(pipeline, work.target) : null),
      pin,
      preferred: work.wanted ?? registry.defaultAgent(),
      preferredBy: work.wanted ? (work.wantedBy ?? 'request') : 'default',
      movable: MOVABLE[work.kind] && !pin,
      needs: { ...(hooks ? { hooks: true } : {}), ...(work.mode === 'auto' ? { autoMode: true } : {}) },
      agents: state.agents,
      usage: state.usage,
      limited: state.limited,
      moves: state.moves,
      paid: state.paid,
      now: now(),
    };
  }

  function tierModel(agentId: AgentId, tier: Tier): string | null {
    try {
      return registry.tiers(agentId)?.[tier] ?? null;
    } catch {
      return null;
    }
  }

  function labelOf(agentId: AgentId, model: string): string {
    try {
      return registry.info(agentId).models.find((item) => item.id === model)?.label ?? model;
    } catch {
      return model;
    }
  }

  /**
   * The router's answer as the app shows it. An agent that lists no models runs its tier pick, as before M6b (fakes
   * and agents whose check failed), and a move says where from.
   */
  function finish(result: RouteInfo, work: Work): RouteInfo {
    let out = result;
    if (out.model === null && !out.pinned) {
      const model = tierModel(out.agentId, work.tier ?? 'standard');
      if (model) out = { ...out, model, modelLabel: labelOf(out.agentId, model) };
    }
    if (out.movedFrom) out = { ...out, reason: movedReason(nameOf(out.movedFrom), out.reason) };
    // Why this kind of work (M6b): a step's reason said only which agent, never why it counted as writing.
    const why = out.pinned ? null : roleReason(work, work.pipeline ?? null);
    if (why) out = { ...out, reason: `${out.reason}; ${why}` };
    return out;
  }

  /** Today's answer on a fixed agent, for when the live state can't be read. */
  function fallback(agentId: AgentId, work: Work): RouteInfo {
    const model = work.model ?? tierModel(agentId, work.tier ?? 'standard');
    const reason = !work.wanted ? 'your default agent' : work.wantedBy === 'pipeline' ? "this pipeline's agent" : 'the agent you chose';
    const role = work.role ?? roleOf(work, work.pipeline ?? null);
    return { agentId, model, modelLabel: model ? labelOf(agentId, model) : `${nameOf(agentId)}'s default model`, role, reason, movedFrom: null, pinned: !!work.model };
  }

  function on(agentId: AgentId, work: Work): RouteInfo {
    try {
      const state = live();
      const listed = state.agents.find((agent) => agent.id === agentId);
      const agent: RouteAgent = listed ? { ...listed, signedIn: true } : { id: agentId, name: nameOf(agentId), signedIn: true, models: [], tiers: null };
      const base = request(work, work.pipeline ?? null, state);
      const pin = pinFor(work, base.role, work.pipeline ?? null, agentId);
      const result = route({ ...base, pin, agents: [agent], preferred: agentId, movable: false });
      return 'error' in result ? fallback(agentId, work) : finish(result, work);
    } catch {
      return fallback(agentId, work);
    }
  }

  async function pick(work: Work): Promise<RouteInfo> {
    await registry.list();
    const preferred = work.wanted ?? registry.defaultAgent();
    if (!preferred) throw new Error(`No agent is ready${work.kind === 'import' ? ' to import' : ''}. Install one and sign in on the Agents page.`);
    // An agent not found yet is looked for again, as before M6b.
    if (!registry.detection(preferred)) await registry.rescan(preferred).catch(() => null);
    const result = route(request(work, await pipelineFor(work), live()));
    if ('error' in result) throw new Error(result.error);
    await detectionOf(registry, result.agentId);
    const agent = registry.info(result.agentId);
    if (agent.auth.state === 'signedOut') throw new Error(`${agent.name} isn't signed in.`);
    return finish(result, work);
  }

  async function session<T>(work: Work, used: RouteInfo, run: (route: RouteInfo) => Promise<T>, failureOf?: (result: T) => string | null | undefined): Promise<T> {
    if (!failureOf) return run(used);
    const startedAt = now();
    let result: T | undefined;
    let thrown: unknown = null;
    try {
      result = await run(used);
    } catch (error) {
      thrown = error ?? new Error('The session failed.');
    }
    const failure = thrown ? (thrown as Error).message : failureOf(result as T);
    const done = (): T => {
      if (thrown) throw thrown;
      return result as T;
    };
    // A usage limit: the failure says so, or the session's agent hit its limit while it ran (the registry's watcher saw
    // the turn end on it, and the job failed in its own words, as a rules session does).
    const limited =
      !!parseUsageLimit(failure) || (!!failure && registry.limits.errors().some((item) => item.agentId === used.agentId && item.at >= startedAt));
    if (!limited || used.pinned || !MOVABLE[work.kind]) return done();
    registry.limits.noteError(used.agentId, failure);
    const next = await pick(work).catch(() => null);
    if (!next || next.agentId === used.agentId) return done();
    const limit = live().limited.find((item) => item.agentId === used.agentId);
    const from = nameOf(used.agentId);
    return run({ ...next, movedFrom: used.agentId, reason: movedReason(from, limit?.reason ?? `${from} hit its usage limit`) });
  }

  // ---- The 80% suggestions, Moves and what `models.get` shows ------------------------------------------------------

  /** When each suggestion was first seen, so `since` stays put while it waits. */
  const firstSeen = new Map<string, number>();

  function nudges(state: Live): RouteNudge[] {
    const found = nudgesFor({ agents: state.agents, usage: state.usage, now: now(), moves: state.moves, dismissed: own().dismissed ?? [], limited: state.limited });
    return found.map((nudge) => {
      if (!firstSeen.has(nudge.id)) firstSeen.set(nudge.id, nudge.since);
      return { ...nudge, since: firstSeen.get(nudge.id) ?? nudge.since };
    });
  }

  /** Each role's automatic pick on the default agent (OpenCode's leave out pay-per-token models while paid fallback is off). */
  function autoFor(role: Role, state: Live): RouteInfo | null {
    const agentId = registry.defaultAgent();
    const agent = state.agents.find((item) => item.id === agentId);
    if (!agent) return null;
    const models = agent.id === 'opencode' && !state.paid.on ? agent.models.filter((model) => billingOf(model) !== 'key') : agent.models;
    const chosen = models.find((model) => model.id === roleDefaults(models, undefined, agent.tiers)[role]) ?? null;
    const base: RouteInfo = {
      agentId: agent.id,
      model: chosen?.id ?? null,
      // OpenCode's labels name the provider already ("Hy4 flash Free (opencode-go)").
      modelLabel: chosen?.label ?? `${agent.name}'s default model`,
      role,
      reason: 'your default agent',
      movedFrom: null,
      pinned: false,
    };
    return chosen ? base : finish(base, { kind: 'step', tier: null });
  }

  function state(): ModelsState {
    const current = live();
    return {
      roles: Role.options.map((role) => ({ role, auto: autoFor(role, current), pick: own().picks?.[role] ?? null })),
      paidFallback: current.paid,
      nudges: nudges(current),
      moves: current.moves,
      limited: current.limited,
    };
  }

  /** `models.changed` only when what the app shows changed: the suggestions, the Moves or the limited agents. */
  let shown = '';
  function check(): void {
    const current = live();
    const next = JSON.stringify([nudges(current).map((nudge) => nudge.id), current.moves, current.limited.map((item) => [item.agentId, item.until])]);
    if (next === shown) return;
    shown = next;
    emit({ name: 'models.changed', payload: {} });
  }
  const changed = () => {
    shown = '';
    check();
  };
  // A fake registry (some tests) has no change feed.
  registry.limits.onChange?.(() => {
    try {
      check();
    } catch (error) {
      console.error('[orchestrator] Checking the model suggestions failed:', error);
    }
  });

  const update = (change: (current: RoutingSettings) => RoutingSettings) =>
    settings.update((current) => ({ ...current, routing: change(current.routing ?? {}) }));

  // ---- Preview -----------------------------------------------------------------------------------------------------

  async function preview(pipelineId: string, workflow?: string): Promise<ModelPreviewItem[]> {
    const entry = pipelineEntry(dataDir, pipelineId);
    if (!entry) throw new Error('That pipeline is no longer in the app.');
    const loaded = await loadPipeline(entry.folder);
    if (!loaded.ok) throw new Error(`This pipeline can't load: ${problemText(loaded.problems)}`);
    const pipeline = loaded.pipeline;
    const workflows = workflow ? pipeline.workflows.filter((item) => item.id === workflow) : pipeline.workflows;
    if (workflow && workflows.length === 0) throw new Error(`This pipeline has no workflow "${workflow}".`);
    const pins = readPins(dataDir, pipelineId);
    const options = { pipeline, pipelineId, agentId: entry.settings.agentId, mode: entry.settings.mode };
    const routeOf = (work: Work) => pick(work).catch(() => null);
    const describe = (agent: string) => pipeline.agents.find((item) => item.name === agent)?.description ?? agent;

    const items: ModelPreviewItem[] = [];
    const agents = new Set<string>();
    for (const flow of workflows) {
      for (const step of flow.allSteps) {
        const target: ModelTarget = { kind: 'step', workflow: flow.id, step: step.id };
        if (step.script) {
          const title = pipeline.scripts.find((script) => script.name === step.script?.ref)?.title ?? step.script.ref;
          items.push({ target, title, route: null, pick: null });
          continue;
        }
        items.push({ target, title: describe(step.agent), route: await routeOf(stepWork({ ...options, step, workflow: flow.id })), pick: pinOf(pins, target) });
      }
      if (flow.kind === 'free') for (const agent of flow.agents) agents.add(agent);
    }
    // Every subagent, wherever it runs, when no workflow is named (the editor's picker); a free workflow's otherwise.
    if (!workflow) for (const agent of pipeline.agents) agents.add(agent.name);
    for (const agent of agents) {
      const target: ModelTarget = { kind: 'agent', agent };
      items.push({ target, title: describe(agent), route: await routeOf(subagentWork({ ...options, agent })), pick: pinOf(pins, target) });
    }
    return items;
  }

  return {
    pick,
    on,
    session,
    handlers: {
      async 'models.get'(): Promise<ModelsState> {
        await registry.list();
        return state();
      },
      async 'models.set'({ role, pick: chosen }): Promise<ModelsState> {
        if (chosen) registry.adapter(chosen.agentId);
        await update((current) => {
          const picks = { ...current.picks };
          if (chosen) picks[role] = chosen;
          else delete picks[role];
          return { ...current, picks };
        });
        changed();
        return state();
      },
      async 'models.setPaidFallback'({ on: paidOn, capUsd }): Promise<ModelsState> {
        await update((current) => ({ ...current, paid: { on: paidOn, capUsd } }));
        changed();
        return state();
      },
      async 'models.move'({ agentId, accept }): Promise<ModelsState> {
        await registry.list();
        const waiting = nudges(live()).filter((nudge) => nudge.agentId === agentId);
        const name = nameOf(agentId);
        const at = now();
        // Stop on an active Move (Settings → Models): a moved agent has no nudge, so "not now" ends its Move. Its
        // windows' nudges are answered too, so work comes back without being asked again until they reset.
        if (!accept && waiting.length === 0 && live().moves.some((move) => move.from === agentId)) {
          await update((routing) => ({ ...routing, moves: (routing.moves ?? []).filter((move) => move.from !== agentId) }));
          const again = nudges(live()).filter((nudge) => nudge.agentId === agentId).map((nudge) => nudge.id);
          if (again.length) await update((routing) => ({ ...routing, dismissed: [...new Set([...(routing.dismissed ?? []), ...again])] }));
          changed();
          return state();
        }
        if (waiting.length === 0) throw new Error(`${name} isn't near a limit now, so there's nothing to move.`);
        if (accept) {
          const to = waiting.find((nudge) => nudge.to)?.to;
          if (!to) throw new Error(`No other signed-in agent can take ${name}'s work now.`);
          const until = waiting.some((nudge) => nudge.resetsAt === null) ? null : Math.max(...waiting.map((nudge) => nudge.resetsAt ?? 0));
          await update((current) => ({
            ...current,
            moves: [...(current.moves ?? []).filter((move) => move.from !== agentId && (move.until === null || move.until > at)), { from: agentId, to, until, acceptedAt: at }],
          }));
        } else {
          // A suggestion's id ends with its window's reset: ids whose reset has passed are dropped.
          const current = (id: string) => {
            const reset = Number(id.slice(id.lastIndexOf(':') + 1));
            return !Number.isFinite(reset) || reset > at;
          };
          await update((routing) => ({ ...routing, dismissed: [...new Set([...(routing.dismissed ?? []).filter(current), ...waiting.map((nudge) => nudge.id)])] }));
        }
        changed();
        return state();
      },
      'models.preview': ({ pipelineId, workflow }) => preview(pipelineId, workflow),
      async 'pipelines.setModelPin'({ pipelineId, target, pick: chosen }): Promise<ModelPreviewItem[]> {
        const entry = pipelineEntry(dataDir, pipelineId);
        if (!entry) throw new Error('That pipeline is no longer in the app.');
        if (chosen) registry.adapter(chosen.agentId);
        const loaded = await loadPipeline(entry.folder);
        if (loaded.ok && target.kind === 'step' && !stepOf(loaded.pipeline, target)) throw new Error(`There is no step "${target.step}" in the workflow "${target.workflow}".`);
        if (loaded.ok && target.kind === 'agent' && !loaded.pipeline.agents.some((agent) => agent.name === target.agent)) throw new Error(`There is no agents/${target.agent}.md.`);
        savePin(dataDir, pipelineId, target, chosen);
        changed();
        return preview(pipelineId, target.kind === 'step' ? target.workflow : undefined);
      },
    },
  };
}
