import { billingOf, estimateCost, type AgentAdapter, type Detection, type Inspection } from '@dashagent/agents';
import type { AgentId, AgentInfo, ModelInfo, Tiers } from '@dashagent/types';
import type { Emit } from '../handlers';
import type { SettingsStore } from '../settings';
import { createUsageCache } from '../usage/cache';
import { createSpend } from '../usage/spend';
import { testUsage } from '../usage/test-usage';
import { watchAdapter, type TurnSpend } from './watch';

/** Build order from build-plan 2.3: it also decides the default agent until the user picks one. */
export const AGENT_ORDER: AgentId[] = ['claude', 'opencode', 'codex', 'antigravity'];

const INSPECT_TIMEOUT_MS = 60_000;

interface AgentState {
  detection: Detection;
  inspection: Inspection | null;
  error: string | null;
  checkedAt: number;
}

function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${what} took longer than ${ms / 1000} s.`)), ms);
    }),
  ]);
}

const notInstalled: Detection = { installed: false, path: null, version: null, source: null };

export interface RegistryOptions {
  /** Where `spend.json` lives; empty keeps spend in memory (tests). */
  dataDir?: string;
  /** For the done-check's injected usage readings (`DASHAGENT_TEST_USAGE`, in a test instance only). */
  env?: NodeJS.ProcessEnv;
}

/** Finds each agent, checks its sign-in, usage and models, and turns that into the list the UI shows. */
export function createRegistry(given: AgentAdapter[], settings: SettingsStore, emit: Emit, now = Date.now, { dataDir = '', env = process.env }: RegistryOptions = {}) {
  const states = new Map<AgentId, AgentState>();
  let scanning: Promise<AgentInfo[]> | null = null;
  // M6: plan windows per agent, for the usage guard and the Agents page: the newest of checks, session events and reads.
  const limits = createUsageCache(
    async (id) => {
      const item = adapter(id);
      // M6b: an agent never checked is checked in full first. Its usage then comes with its models, which Antigravity's
      // per-group windows are mapped through (a bare read before that would limit the whole agent).
      if (!states.get(id)?.inspection) return (await rescan(id)).usage;
      const detection = states.get(id)?.detection;
      if (!item.readUsage || !detection?.installed) return null;
      return withTimeout(item.readUsage(detection), INSPECT_TIMEOUT_MS, `Reading ${item.name}'s usage`);
    },
    now,
    testUsage(env),
  );
  // M6b: pay-per-token spend this month, against the paid-fallback cap.
  const spend = createSpend(dataDir, now);

  /** A listed model of the agent's, by id. */
  function modelInfo(agentId: AgentId, model: string | null): ModelInfo | null {
    return model ? (states.get(agentId)?.inspection?.models.find((item) => item.id === model) ?? null) : null;
  }

  /** A turn on a pay-per-token model adds what it cost (the agent's figure, else the estimate) to this month's spend. */
  function noteSpend(agentId: AgentId, turn: TurnSpend): void {
    const info = modelInfo(agentId, turn.model);
    if (!info || billingOf(info) !== 'key') return;
    const usd = turn.costUsd ?? estimateCost({ model: info, inputTokens: turn.inputTokens, outputTokens: turn.outputTokens, textChars: turn.textChars }).usd;
    spend.add(usd);
  }

  // M6b: every session any part of the app starts is watched here: its readings, its usage-limit failures and its spend.
  const adapters = given.map((item) =>
    watchAdapter(item, {
      limits: (agentId, usage) => limits.note(agentId, usage),
      failed: (agentId, error) => limits.noteError(agentId, error),
      turn: noteSpend,
    }),
  );
  const byId = new Map(adapters.map((item) => [item.id, item]));

  function adapter(id: AgentId): AgentAdapter {
    const found = byId.get(id);
    if (!found) throw new Error(`No adapter for ${id}.`);
    return found;
  }

  async function check(item: AgentAdapter): Promise<AgentState> {
    let detection = notInstalled;
    try {
      detection = await withTimeout(item.detect(), INSPECT_TIMEOUT_MS, `Finding ${item.name}`);
      const inspection = detection.installed
        ? await withTimeout(item.inspect(detection), INSPECT_TIMEOUT_MS, `Checking ${item.name}`)
        : null;
      return { detection, inspection, error: null, checkedAt: now() };
    } catch (error) {
      return { detection, inspection: null, error: (error as Error).message, checkedAt: now() };
    }
  }

  function tiersFor(item: AgentAdapter, state: AgentState | undefined): Tiers | null {
    return settings.get().tiers[item.id] ?? (state?.inspection ? item.defaultTiers(state.inspection.models) : null);
  }

  /** The user's pick, or else the first signed-in agent in build order. */
  function defaultAgent(): AgentId | null {
    const chosen = settings.get().defaultAgent;
    if (chosen) return chosen;
    return AGENT_ORDER.find((id) => states.get(id)?.inspection?.auth.state === 'signedIn') ?? null;
  }

  function info(item: AgentAdapter): AgentInfo {
    const state = states.get(item.id);
    const detection = state?.detection ?? notInstalled;
    return {
      id: item.id,
      name: item.name,
      installed: detection.installed,
      version: detection.version,
      path: detection.path,
      source: detection.source,
      auth: state?.inspection?.auth ?? { state: 'unknown', method: null, plan: null },
      providers: state?.inspection?.providers ?? [],
      connections: settings
        .get()
        .providers.filter((link) => link.agentId === item.id)
        .map(({ provider, keyName }) => ({ provider, keyName })),
      usage: limits.get(item.id),
      models: state?.inspection?.models ?? [],
      tiers: tiersFor(item, state),
      isDefault: defaultAgent() === item.id,
      error: state?.error ?? null,
      checkedAt: state?.checkedAt ?? 0,
    };
  }

  function list(): AgentInfo[] {
    return AGENT_ORDER.filter((id) => byId.has(id)).map((id) => info(adapter(id)));
  }

  function changed(): AgentInfo[] {
    const agents = list();
    emit({ name: 'agents.changed', payload: agents });
    return agents;
  }

  /** Checks every agent at once. A scan already running is shared, not repeated. */
  function scan(): Promise<AgentInfo[]> {
    scanning ??= Promise.all(
      adapters.map(async (item) => {
        const state = await check(item);
        states.set(item.id, state);
        limits.note(item.id, state.inspection?.usage ?? null);
      }),
    )
      .then(changed)
      .finally(() => {
        scanning = null;
      });
    return scanning;
  }

  async function rescan(id: AgentId): Promise<AgentInfo> {
    const state = await check(adapter(id));
    states.set(id, state);
    limits.note(id, state.inspection?.usage ?? null);
    changed();
    return info(adapter(id));
  }

  return {
    adapter,
    scan,
    rescan,
    changed,
    /** The cached list, scanning first if nothing has been checked yet (or waiting for the scan going now). */
    list: () => scanning ?? (states.size === 0 ? scan() : Promise.resolve(list())),
    info: (id: AgentId) => info(adapter(id)),
    /** M6b: the list as checked so far, without waiting (routing reads it on every pick). */
    current: list,
    defaultAgent,
    detection: (id: AgentId) => states.get(id)?.detection ?? null,
    tiers: (id: AgentId) => tiersFor(adapter(id), states.get(id)),
    /** M6: the usage guard's readings. M6b: and the usage-limit failures, for routing. */
    limits,
    /** M6b: pay-per-token spend this month. */
    spend,
  };
}

export type Registry = ReturnType<typeof createRegistry>;
