import type { AgentAdapter, Detection, Inspection } from '@dashagent/agents';
import type { AgentId, AgentInfo, Tiers } from '@dashagent/types';
import type { Emit } from '../handlers';
import type { SettingsStore } from '../settings';
import { createUsageCache } from '../usage/cache';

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

/** Finds each agent, checks its sign-in, usage and models, and turns that into the list the UI shows. */
export function createRegistry(adapters: AgentAdapter[], settings: SettingsStore, emit: Emit, now = Date.now) {
  const byId = new Map(adapters.map((adapter) => [adapter.id, adapter]));
  const states = new Map<AgentId, AgentState>();
  let scanning: Promise<AgentInfo[]> | null = null;
  // M6: plan windows per agent, for the usage guard and the Agents page: the newest of checks, session events and reads.
  const limits = createUsageCache(async (id) => {
    const item = adapter(id);
    const detection = states.get(id)?.detection;
    if (!item.readUsage || !detection?.installed) return null;
    return withTimeout(item.readUsage(detection), INSPECT_TIMEOUT_MS, `Reading ${item.name}'s usage`);
  }, now);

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
    /** The cached list, scanning first if nothing has been checked yet. */
    list: () => (states.size === 0 ? scan() : Promise.resolve(list())),
    info: (id: AgentId) => info(adapter(id)),
    defaultAgent,
    detection: (id: AgentId) => states.get(id)?.detection ?? null,
    tiers: (id: AgentId) => tiersFor(adapter(id), states.get(id)),
    /** M6: the usage guard's readings. */
    limits,
  };
}

export type Registry = ReturnType<typeof createRegistry>;
