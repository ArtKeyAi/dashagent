import type {
  AgentId,
  AgentInfo,
  AppEvent,
  ModelInfo,
  ModelPick,
  ModelPreviewItem,
  ModelTarget,
  ModelsState,
  PaidFallback,
  PipelineDetail,
  Role,
  RouteInfo,
  RouteMove,
  RouteNudge,
  LimitedAgent,
  StepInfo,
  UsageWindow,
} from '@dashagent/types';
import type { DemoContext, Handler } from './backend';

/**
 * Development only: smart model choosing (M6b), in memory. The roles and their automatic picks, your picks, paid
 * fallback, the 80% nudge and moves, pins per step, and model names on runs and jobs.
 *
 * The other demo areas don't know about models. This module wraps their results (runs, jobs, imports, activity,
 * changes, pipeline details, agents) and adds `route` and `modelLabel`. Their own events are sent once more with the
 * same additions (through `tap`), in the same tick, so a page never keeps an undecorated snapshot. The demo router
 * below stands in for the orchestrator's: the UI never works any of this out itself.
 */

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;

type PipelinePicks = Partial<Record<Role | 'all', ModelPick>>;

const STRENGTH: Record<Role, number> = { code: 2, writing: 3, extraction: 1, summary: 1, general: 2 };
const ROLE_WORDS: Record<Role, string> = {
  code: 'UI code',
  writing: 'writing',
  extraction: 'extraction',
  summary: 'summaries',
  general: 'general work',
};
const AGENT_NAMES: Record<AgentId, string> = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode', antigravity: 'Antigravity' };

// ---- Catalogs (names from the M6b spike; plans have no per-token price) ----

const plan = (id: string, label: string, family: string, strength: number, contextTokens: number | null, description: string | null = null): ModelInfo => ({
  id,
  label,
  description,
  family,
  strength,
  price: null,
  free: false,
  contextTokens,
});
const priced = (id: string, label: string, family: string | null, strength: number, inputPerM: number, outputPerM: number, contextTokens: number | null): ModelInfo => ({
  id,
  label,
  description: null,
  family,
  strength,
  price: { inputPerM, outputPerM },
  free: inputPerM === 0 && outputPerM === 0,
  contextTokens,
});

const claudeCatalog: ModelInfo[] = [
  plan('opus', 'Opus 5.5', 'claude-opus', 3, 1_000_000, 'Most capable, for long and complex work'),
  plan('sonnet', 'Sonnet 5.5', 'claude-sonnet', 2, 1_000_000, 'Balanced speed and capability'),
  plan('haiku', 'Haiku 5.5', 'claude-haiku', 1, 1_000_000, 'Quickest and cheapest'),
];

const codexCatalog: ModelInfo[] = [
  plan('gpt-6-astra@high', 'GPT-6 Astra', 'gpt-astra', 3, 1_050_000),
  plan('gpt-6.1-sol@medium', 'GPT-6.1 Sol', 'gpt-sol', 2, 1_050_000),
  plan('gpt-6-luna@low', 'GPT-6 Luna', 'gpt-luna', 1, 1_050_000),
];

const openCodeCatalog: ModelInfo[] = [
  priced('opencode/seaglass-alpha-free', 'Seaglass Alpha Free', null, 2, 0, 0, 1_048_576),
  priced('opencode-go/hy4-flash-free', 'Hy4 Flash Free', 'hy-flash-free', 1, 0, 0, 1_048_576),
  priced('opencode-go/glm-5.3', 'GLM-5.3', 'glm', 2, 1.4, 4.4, 1_000_000),
  priced('opencode-go/kimi-k3.1-pro', 'Kimi K3.1 Pro', 'kimi-pro', 3, 2, 10, 1_048_576),
  plan('github-copilot/claude-sonnet-5.5', 'Claude Sonnet 5.5 (Copilot)', 'claude-sonnet', 2, 1_000_000),
  plan('github-copilot/gpt-6.2-sol', 'GPT-6.2 Sol (Copilot)', 'gpt-sol', 3, 1_050_000),
  priced('openrouter/anthropic/claude-sonnet-5.5', 'Claude Sonnet 5.5 (OpenRouter)', 'claude-sonnet', 2, 2, 10, 1_000_000),
  priced('openrouter/google/gemma-4-31b-it:free', 'Gemma 4 31B, free (OpenRouter)', 'gemma', 1, 0, 0, 262_144),
];

/** A 120-character model id, as some OpenRouter routes come. */
export const LONG_MODEL_ID = 'openrouter/nousresearch/nousresearch-hermes-4-405b-instruct-thinking-preview-2026-11-04-extended-context-beta-exacto:free'.padEnd(120, 'x').slice(0, 120);

/** Forty models: the picker filters, scrolls and wraps, and one id is 120 characters with no name of its own. */
const worstCatalog: ModelInfo[] = Array.from({ length: 40 }, (_, i): ModelInfo => {
  if (i === 0) return { id: LONG_MODEL_ID, label: LONG_MODEL_ID, description: null, family: null, strength: 1, price: { inputPerM: 0, outputPerM: 0 }, free: true, contextTokens: null };
  if (i === 1) return plan('opus', 'Opus 5.5', 'claude-opus', 3, 1_000_000, 'Most capable, for long and complex work');
  if (i === 2) return plan('sonnet', 'Sonnet 5.5', 'claude-sonnet', 2, 1_000_000);
  if (i === 3) return priced('expensive-reasoner', 'Claude Fable 5.2 Extended Thinking Preview for Enterprise Workloads (1M)', 'claude-fable', 3, 150, 600, 1_000_000);
  if (i === 4) return { id: 'j', label: 'J', description: null, strength: 2, contextTokens: 4096 };
  const family = ['claude-haiku', 'claude-sonnet', 'gpt-sol', 'gemini', 'qwen-max', 'glm'][i % 6]!;
  return priced(`model-${i}`, `Model ${i} ${family}`, family, (i % 3) + 1, i % 5 === 0 ? 0 : i / 4, i % 5 === 0 ? 0 : i / 2, i % 7 === 0 ? null : 128_000 * (i % 4 + 1));
});

// ---- Words ----

const day0 = new Intl.DateTimeFormat(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
const until = (at: number | null) => (at === null ? 'its window resets' : day0.format(at));

const windowKind = (window: UsageWindow): UsageWindow['kind'] =>
  window.id === 'five_hour' || window.id === 'primary' || /5-hour/i.test(window.label) ? 'fiveHour' : window.id === 'seven_day' || window.id === 'secondary' || /^weekly/i.test(window.label) ? 'weekly' : 'other';

/** The role a step or subagent does, from what it declares or its words (the M6b keyword table). */
function inferRole(...words: Array<string | null | undefined>): Role {
  const text = words.filter(Boolean).join(' ').toLowerCase();
  if (/\b(ui|react|frontend|dashboard|component)\b/.test(text)) return 'code';
  if (/(extract|classif|tag|pars|score|categoris|sort|rank|check)/.test(text)) return 'extraction';
  if (/(summar|digest|recap|ideas|teaser)/.test(text)) return 'summary';
  if (/(writ|draft|edit|review|analys|assess|brief|judg|pitch|reply|translat)/.test(text)) return 'writing';
  return 'general';
}

export function modelsDemo(context: DemoContext, previous: Record<string, Handler>): Record<string, Handler> {
  const { fixture, sleep } = context;
  const now = Date.now();
  const worst = fixture === 'worst';
  const empty = fixture === 'empty';

  // ---- State ----

  const picks: Partial<Record<Role, ModelPick>> = worst
    ? { writing: { agentId: 'claude', model: 'claude-opus-4-0-retired' }, extraction: { agentId: 'claude', model: LONG_MODEL_ID } }
    : empty
      ? {}
      : { summary: { agentId: 'opencode', model: 'opencode-go/hy4-flash-free' } };
  const pipelinePicks = new Map<string, PipelinePicks>(
    worst
      ? [['wrst0006', { all: { agentId: 'claude', model: LONG_MODEL_ID }, writing: { agentId: 'codex', model: 'gpt-6-astra@high' } }]]
      : empty
        ? []
        : [['seostdo1', { writing: { agentId: 'claude', model: 'opus' } }]],
  );
  /** Per pipeline: `step:<workflow>:<step>` or `agent:<name>` to a pick. */
  const pins = new Map<string, Map<string, ModelPick>>(
    worst
      ? [['wrst0006', new Map([['agent:writer', { agentId: 'claude', model: LONG_MODEL_ID }]])]]
      : empty
        ? []
        : [['seostdo1', new Map([['step:outreach:outreach', { agentId: 'codex', model: 'gpt-6.1-sol@medium' }]])]],
  );
  const month = new Date().toISOString().slice(0, 7);
  let paid: PaidFallback = worst
    ? { on: true, capUsd: 10000, spentUsd: 12345.678, month }
    : { on: false, capUsd: 5, spentUsd: empty ? 0 : 0.42, month };

  const weeklyReset = now + 1 * day + 9 * hour + 18 * minute;
  let nudges: RouteNudge[] = worst
    ? [
        { id: `claude:weekly:${now + 6 * day}`, agentId: 'claude', window: 'weekly', windowLabel: 'weekly window', usedPercent: 99.6, resetsAt: now + 6 * day + 23 * hour, to: null, since: now - 3 * day },
        { id: 'antigravity:other:none', agentId: 'antigravity', window: 'other', windowLabel: 'Claude and GPT models: 5-hour limit', usedPercent: 80, resetsAt: null, to: 'claude', since: now - 26 * hour },
      ]
    : empty
      ? []
      : [{ id: `claude:weekly:${weeklyReset}`, agentId: 'claude', window: 'weekly', windowLabel: 'weekly window', usedPercent: 82, resetsAt: weeklyReset, to: 'codex', since: now - 25 * minute }];
  let moves: RouteMove[] = worst ? [{ from: 'antigravity', to: 'claude', until: null, acceptedAt: now - 2 * day }] : [];
  const limited: LimitedAgent[] = worst ? [{ agentId: 'claude', until: now + 47 * minute, reason: '5-hour window at 100%' }] : [];

  const changed = () => context.emit({ name: 'models.changed', payload: {} });
  const base = (method: string, params: unknown) => (previous[method] as (params: unknown) => Promise<unknown>)(params);

  // ---- Agents: the backend's own objects gain the M6b fields in place, so its later events carry them too ----

  let agents: AgentInfo[] = [];
  const enriched = new WeakSet<object>();
  const enrich = (agent: AgentInfo): AgentInfo => {
    if (enriched.has(agent) || empty) return agent;
    enriched.add(agent);
    const windows = (agent.usage?.windows ?? []).map((window) => ({ ...window, kind: window.kind ?? windowKind(window) }));
    if (agent.id === 'claude') {
      agent.models = worst ? worstCatalog : claudeCatalog;
      if (!worst && agent.usage) {
        agent.usage = {
          ...agent.usage,
          windows: windows.map((window) => (window.kind === 'weekly' ? { ...window, usedPercent: 82, resetsAt: weeklyReset } : window)),
        };
      } else if (agent.usage) agent.usage = { ...agent.usage, windows };
    } else if (agent.id === 'codex' && !worst) {
      agent.models = codexCatalog;
      agent.auth = { state: 'signedIn', method: 'chatgpt', plan: 'plus' };
      agent.usage = {
        windows: [
          { id: 'primary', label: '5-hour limit', usedPercent: 12, resetsAt: now + 3 * hour + 40 * minute, kind: 'fiveHour' },
          { id: 'secondary', label: 'Weekly limit', usedPercent: 31, resetsAt: now + 4 * day, kind: 'weekly' },
        ],
        checkedAt: now - 2 * minute,
      };
    } else if (agent.id === 'opencode' && (!worst || agent.providers.length > 0)) {
      agent.models = openCodeCatalog;
      if (!worst) agent.providers = ['opencode', 'opencode-go', 'github-copilot', 'openrouter'];
    } else if (agent.usage) {
      agent.usage = { ...agent.usage, windows };
    }
    if (agent.id === 'antigravity' && worst) agent.models = agent.models.map((model) => ({ ...model, family: 'gemini', strength: 3, price: null, contextTokens: 1_048_576 }));
    return agent;
  };
  const seeAgents = (list: AgentInfo[]) => {
    agents = list.map(enrich);
    return agents;
  };
  const loadAgents = async () => (agents.length > 0 ? agents : seeAgents((await base('agents.list', {})) as AgentInfo[]));

  const ready = (agent: AgentInfo) => agent.installed && !agent.error && (agent.auth.state === 'signedIn' || agent.providers.length > 0) && agent.models.length > 0;
  const agentOf = (id: AgentId) => agents.find((agent) => agent.id === id) ?? null;
  const labelOf = (pick: ModelPick) => agentOf(pick.agentId)?.models.find((model) => model.id === pick.model)?.label ?? pick.model;
  const defaultAgent = () => agents.find((agent) => agent.isDefault && ready(agent)) ?? agents.find(ready) ?? null;

  /** The model on an agent closest to the role's strength, the cheapest when several tie. */
  const modelFor = (agentId: AgentId, role: Role): ModelInfo | null => {
    const models = agentOf(agentId)?.models ?? [];
    const target = STRENGTH[role];
    const cost = (model: ModelInfo) => (model.price ? model.price.inputPerM + model.price.outputPerM : 0);
    return [...models].sort((a, b) => Math.abs((a.strength ?? 2) - target) - Math.abs((b.strength ?? 2) - target) || cost(a) - cost(b))[0] ?? null;
  };

  /** Where work of a role runs on its agent (or the one a move or a limit sends it to), and why. */
  /** `at`: when finished work started. A move or a limit only reroutes work that starts after it (finished runs keep theirs). */
  const autoRoute = (role: Role, agentId: AgentId | null, why: string, at?: number): RouteInfo | null => {
    const start = agentId ?? defaultAgent()?.id ?? null;
    if (!start) return null;
    let target = start;
    let reason = why;
    let movedFrom: AgentId | null = null;
    const move = moves.find((m) => m.from === start && (at === undefined || m.acceptedAt <= at));
    const limit = at === undefined ? limited.find((l) => l.agentId === start) : undefined;
    const other = agents.find((agent) => agent.id !== start && ready(agent));
    if (move && agentOf(move.to)) {
      target = move.to;
      movedFrom = start;
      reason = `moved from ${AGENT_NAMES[start]} until ${until(move.until)}`;
    } else if (limit && other) {
      target = other.id;
      movedFrom = start;
      reason = `moved from ${AGENT_NAMES[start]}, ${limit.reason}`;
    }
    const model = modelFor(target, role);
    return { agentId: target, model: model?.id ?? null, modelLabel: model?.label ?? AGENT_NAMES[target], role, reason, movedFrom, pinned: false };
  };
  const pinned = (pick: ModelPick, role: Role, reason: string): RouteInfo => ({
    agentId: pick.agentId,
    model: pick.model,
    modelLabel: labelOf(pick),
    role,
    reason,
    movedFrom: null,
    pinned: true,
  });
  const defaultWhy = (role: Role) =>
    role === 'writing' ? 'the most capable model on your default agent' : STRENGTH[role] === 1 ? 'the quickest model on your default agent' : 'your default agent';

  /** The full precedence: the step's pin, the pipeline's role or all-work pick, your role pick, then the agent's best fit. */
  const routeFor = (role: Role, pipeline: Pick<PipelineDetail, 'id' | 'settings'> | null, pinKey: string | null, agentId?: AgentId | null, at?: number): RouteInfo | null => {
    const pin = pipeline && pinKey ? pins.get(pipeline.id)?.get(pinKey) : undefined;
    if (pin) return pinned(pin, role, pinKey!.startsWith('agent:') ? 'your pick for this subagent' : 'your pick for this step');
    const ofPipeline = pipeline ? pipelinePicks.get(pipeline.id) : undefined;
    if (ofPipeline?.[role]) return pinned(ofPipeline[role]!, role, `this pipeline’s pick for ${ROLE_WORDS[role]}`);
    if (ofPipeline?.all) return pinned(ofPipeline.all, role, 'this pipeline’s pick for all work');
    if (picks[role]) return pinned(picks[role]!, role, `your pick for ${ROLE_WORDS[role]}`);
    const agent = agentId ?? pipeline?.settings.agentId ?? null;
    const own = agent && agent !== defaultAgent()?.id;
    return autoRoute(role, agent, own ? 'this pipeline’s agent' : defaultWhy(role), at);
  };

  // ---- Pipelines, read once and kept for the synchronous decorations ----

  const details = new Map<string, PipelineDetail>();
  const stepInfo = (pipelineId: string, workflow: string | null, stepId: string): StepInfo | null => {
    const detail = details.get(pipelineId);
    if (!detail) return null;
    const flows = detail.workflows ?? [];
    const own = flows.find((w) => w.id === (workflow ?? 'default'))?.steps.find((s) => s.id === stepId);
    return own ?? detail.steps.find((s) => s.id === stepId) ?? flows.flatMap((w) => w.steps).find((s) => s.id === stepId) ?? null;
  };
  const roleOfStep = (step: Pick<StepInfo, 'id' | 'agent' | 'title' | 'role'>): Role => step.role ?? inferRole(step.id, step.agent, step.title);

  const decorateDetail = (detail: PipelineDetail): PipelineDetail => {
    const withRole = (step: StepInfo): StepInfo => ({ ...step, role: roleOfStep(step) });
    const next: PipelineDetail = {
      ...detail,
      settings: { ...detail.settings, models: { ...(pipelinePicks.get(detail.id) ?? {}) } },
      steps: detail.steps.map(withRole),
      ...(detail.workflows ? { workflows: detail.workflows.map((w) => ({ ...w, steps: w.steps.map(withRole) })) } : {}),
    };
    details.set(detail.id, next);
    return next;
  };

  // ---- Decorations by shape ----

  type Plain = Record<string, unknown>;
  const has = (o: Plain, ...keys: string[]) => keys.every((key) => key in o);

  const decorateRun = (run: Plain): Plain => {
    const pipelineId = run.pipelineId as string;
    const detail = details.get(pipelineId) ?? null;
    const workflow = (run.workflow as string | null | undefined) ?? null;
    const script = run.kind === 'script';
    const subagents = run.kind === 'task' || Boolean(run.turns);
    const steps = (run.steps as Plain[]).map((step) => {
      if (step.route !== undefined) return step;
      const info = stepInfo(pipelineId, workflow, step.id as string);
      if (script || info?.script) return { ...step, route: null };
      const role = info ? roleOfStep(info) : inferRole(step.id as string, step.agent as string, step.title as string);
      const pinKey = subagents ? `agent:${step.agent as string}` : `step:${workflow ?? 'default'}:${step.id as string}`;
      const active = run.status === 'running' || run.status === 'waiting';
      let route = routeFor(role, detail, pinKey, run.agentId as AgentId, active ? undefined : (run.startedAt as number));
      // The demo's moved step: support run 6 drafted its replies while Claude Code's 5-hour window was full.
      const movedHere = (pipelineId === 'support1' && run.number === 6 && step.id === 'draft') || (worst && step.status === 'done' && Number(run.number) % 3 === 0);
      if (route && movedHere && !route.pinned) {
        const model = modelFor('codex', role) ?? modelFor('claude', role);
        route = {
          ...route,
          agentId: 'codex',
          model: model?.id ?? null,
          modelLabel: model?.label ?? 'Codex',
          movedFrom: 'claude',
          reason: worst ? 'moved from Claude Code (5-hour 100%), because its usage limit error came back mid-step and the retry ran here' : 'moved from Claude Code (5-hour 100%)',
        };
      }
      return { ...step, route };
    });
    return { ...run, steps };
  };

  const roleOfJob = (kind: string): Role => (kind === 'rule' ? 'extraction' : kind === 'consolidate' ? 'writing' : 'code');
  const requested = new Map<string, ModelPick>();
  const jobRoute = (id: string, agentId: AgentId, role: Role): RouteInfo | null => {
    const pick = requested.get(id);
    if (pick) return pinned(pick, role, 'your pick for this job');
    return autoRoute(role, agentId, agentId === defaultAgent()?.id ? defaultWhy(role) : 'the agent you picked');
  };

  const decorate = (value: unknown, depth = 0): unknown => {
    if (depth > 4 || value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map((item) => decorate(item, depth + 1));
    const o = value as Plain;
    if (has(o, 'installed', 'models', 'auth')) return enrich(o as unknown as AgentInfo);
    if (has(o, 'steps', 'number', 'gates', 'mode')) return decorateRun(o);
    if (has(o, 'settings', 'folder', 'hasManifest')) return decorateDetail(o as unknown as PipelineDetail);
    if (has(o, 'progress', 'request', 'tier', 'kind', 'startedAt') && o.route === undefined) {
      return { ...o, route: jobRoute(o.id as string, o.agentId as AgentId, 'code') };
    }
    if (has(o, 'source', 'progress', 'tier', 'status') && o.route === undefined) {
      return { ...o, route: o.agentId ? jobRoute(o.id as string, o.agentId as AgentId, 'writing') : null };
    }
    if (has(o, 'queuedAt', 'kind') && o.route === undefined) {
      const role = roleOfJob(o.kind as string);
      return { ...o, route: routeFor(role, details.get(o.pipelineId as string) ?? null, null) };
    }
    if (has(o, 'since', 'label', 'agentId', 'kind') && o.modelLabel === undefined) {
      const kind = o.kind as string;
      const role: Role = kind === 'edit' || kind === 'suggestion' ? 'code' : kind === 'import' ? 'writing' : kind === 'learning' ? 'extraction' : kind === 'test' ? 'summary' : 'general';
      return { ...o, modelLabel: modelFor(o.agentId as AgentId, role)?.label ?? null };
    }
    if (has(o, 'canUndo', 'undone', 'at', 'kind') && o.modelLabel === undefined) {
      const strength = o.tier === 'strong' ? 'writing' : o.tier === 'fast' ? 'extraction' : 'code';
      return { ...o, modelLabel: o.agentId ? (modelFor(o.agentId as AgentId, strength)?.label ?? null) : null };
    }
    let changedAny = false;
    const out: Plain = {};
    for (const [key, item] of Object.entries(o)) {
      const next = decorate(item, depth + 1);
      if (next !== item) changedAny = true;
      out[key] = next;
    }
    return changedAny ? out : o;
  };

  // The other areas' events, sent once more with the model fields. Listeners see both in one tick; the last wins.
  const sent = new WeakSet<object>();
  const follow = new Set<AppEvent['name']>(['runs.event', 'activity.changed', 'imports.changed', 'dashboards.changed', 'pipelines.changed']);
  context.tap((event) => {
    if (!follow.has(event.name) || sent.has(event.payload as object)) return;
    if (event.name === 'runs.event' && event.payload.event.type !== 'run') return;
    if (event.name === 'pipelines.changed') {
      // A setting changed somewhere: read the details again, so later decorations see it.
      for (const summary of event.payload) if (details.has(summary.id)) void base('pipelines.get', { pipelineId: summary.id }).then((d) => decorate(d));
      return;
    }
    const payload = decorate(event.payload) as object;
    if (payload === event.payload) return;
    sent.add(payload);
    context.emit({ ...event, payload } as AppEvent);
  });

  // Read every pipeline once, so runs that arrive by event can be decorated at once.
  void (async () => {
    await loadAgents().catch(() => {});
    const list = (await base('pipelines.list', {}).catch(() => [])) as Array<{ id: string }>;
    for (const summary of list) await base('pipelines.get', { pipelineId: summary.id }).then((d) => decorate(d), () => {});
  })();

  // ---- Models API ----

  const state = (): ModelsState => {
    const roles = (['code', 'writing', 'extraction', 'summary', 'general'] as const).map((role) => ({
      role,
      auto: autoRoute(role, null, defaultWhy(role)),
      pick: picks[role] ?? null,
    }));
    return structuredClone({ roles, paidFallback: paid, nudges, moves, limited });
  };

  const preview = async (pipelineId: string, workflow?: string): Promise<ModelPreviewItem[]> => {
    const detail = decorate(await base('pipelines.get', { pipelineId })) as PipelineDetail;
    const flows = (detail.workflows ?? [{ id: 'default', kind: 'steps', steps: detail.steps }]).filter((w) => !workflow || w.id === workflow);
    const pinOf = (key: string) => pins.get(pipelineId)?.get(key) ?? null;
    const items: ModelPreviewItem[] = [];
    for (const flow of flows) {
      for (const step of flow.steps) {
        const key = `step:${flow.id}:${step.id}`;
        const target: ModelTarget = { kind: 'step', workflow: flow.id, step: step.id };
        items.push({ target, title: step.title, route: step.script ? null : routeFor(roleOfStep(step), detail, key), pick: step.script ? null : pinOf(key) });
      }
    }
    if (!workflow) {
      for (const agent of detail.agents) {
        const key = `agent:${agent.name}`;
        items.push({ target: { kind: 'agent', agent: agent.name }, title: agent.name, route: routeFor(inferRole(agent.name, agent.description), detail, key), pick: pinOf(key) });
      }
    }
    return structuredClone(items);
  };

  const failIfWorst = () => {
    if (worst) throw new Error("Couldn't save settings.json: EPERM: operation not permitted, rename 'settings.json.tmp' -> 'settings.json'. Another program may have the file open.");
  };

  // Every other area's results gain the model fields.
  const wrapped: Record<string, Handler> = {};
  for (const [method, handler] of Object.entries(previous)) {
    wrapped[method] = (async (params: never) => {
      const result = await (handler as (params: never) => unknown)(params);
      // Model names come from the agents' lists: read them first (once), so nothing is decorated without them.
      if (!method.startsWith('agents.')) await loadAgents().catch(() => {});
      if (method.startsWith('agents.') && Array.isArray(result)) return seeAgents(result as AgentInfo[]);
      return decorate(result);
    }) as Handler;
  }

  const withModel = (method: string) =>
    (async (params: { agentId?: AgentId | null; model?: string }) => {
      const { model, ...rest } = params;
      const result = (await (previous[method] as (p: unknown) => Promise<{ id: string; agentId: AgentId | null }>)(rest)) as { id: string; agentId: AgentId | null };
      const agentId = rest.agentId ?? result.agentId ?? defaultAgent()?.id ?? null;
      if (model && agentId) requested.set(result.id, { agentId, model });
      return decorate(result);
    }) as Handler;

  return {
    ...wrapped,
    'pipelines.create': withModel('pipelines.create'),
    'dashboards.change': withModel('dashboards.change'),
    'imports.start': withModel('imports.start'),
    'imports.update': withModel('imports.update'),

    'pipelines.update': (async ({ pipelineId, models, ...change }: { pipelineId: string; models?: PipelinePicks }) => {
      if (models !== undefined) {
        await sleep(200);
        pipelinePicks.set(pipelineId, { ...models });
        changed();
      }
      const others = Object.keys(change).length > 0;
      const detail = others ? await base('pipelines.update', { pipelineId, ...change }) : await base('pipelines.get', { pipelineId });
      return decorate(detail);
    }) as Handler,

    'models.get': async () => {
      await loadAgents();
      await sleep(worst ? 600 : 160);
      return state();
    },
    'models.set': (async ({ role, pick }: { role: Role; pick: ModelPick | null }) => {
      await sleep(250);
      failIfWorst();
      if (pick) picks[role] = pick;
      else delete picks[role];
      changed();
      return state();
    }) as Handler,
    'models.setPaidFallback': (async ({ on, capUsd }: { on: boolean; capUsd: number }) => {
      await sleep(250);
      paid = { ...paid, on, capUsd };
      changed();
      return state();
    }) as Handler,
    'models.move': (async ({ agentId, accept }: { agentId: AgentId; accept: boolean }) => {
      await sleep(350);
      const nudge = nudges.find((n) => n.agentId === agentId);
      nudges = nudges.filter((n) => n !== nudge);
      if (accept) {
        if (!nudge?.to) throw new Error(`No other signed-in agent can take ${AGENT_NAMES[agentId]}’s movable work now.`);
        moves = [...moves.filter((m) => m.from !== agentId), { from: agentId, to: nudge.to, until: nudge.resetsAt, acceptedAt: Date.now() }];
      } else {
        // Not now, or Stop: the contract can't tell them apart (asked in ui-b.md), so both end a move from this agent.
        moves = moves.filter((m) => m.from !== agentId);
      }
      changed();
      return state();
    }) as Handler,
    'models.preview': (async ({ pipelineId, workflow }: { pipelineId: string; workflow?: string }) => {
      await loadAgents();
      await sleep(worst ? 500 : 150);
      return preview(pipelineId, workflow);
    }) as Handler,
    'pipelines.setModelPin': (async ({ pipelineId, target, pick }: { pipelineId: string; target: ModelTarget; pick: ModelPick | null }) => {
      await sleep(250);
      const key = target.kind === 'step' ? `step:${target.workflow}:${target.step}` : `agent:${target.agent}`;
      const map = pins.get(pipelineId) ?? new Map<string, ModelPick>();
      if (pick) map.set(key, pick);
      else map.delete(key);
      pins.set(pipelineId, map);
      changed();
      return preview(pipelineId);
    }) as Handler,
  };
}
