import type { AgentId, AgentInfo, ModelInfo, ModelPick, ModelsState, PipelineSettings, Role, RouteInfo } from '@dashagent/types';
import { agentNames } from '@/pipelines/describe';

/**
 * How models read in the UI (M6b): the kinds of work, a route's one line, a model's price and context. Wording only:
 * every pick, route and reason comes from the API. Model names everywhere, never tier words.
 */

export const roleOrder: Role[] = ['code', 'writing', 'extraction', 'summary', 'general'];

export const roleInfo: Record<Role, { label: string; short: string; hint: string }> = {
  code: { label: 'UI code', short: 'UI code', hint: 'Create, dashboard changes and suggested updates.' },
  writing: { label: 'Writing and judgment', short: 'Writing', hint: 'Imports, tidying rules, and steps that write or review.' },
  extraction: { label: 'Extraction and classification', short: 'Extraction', hint: 'Learning rules, and steps that extract, tag or score.' },
  summary: { label: 'Quick summaries', short: 'Summaries', hint: 'Steps that summarise, digest or recap.' },
  general: { label: 'General work', short: 'General', hint: 'Chats, orchestrators, coordinators and anything else.' },
};

/** "Sonnet 5.5 on Claude Code". */
export const modelOn = (route: Pick<RouteInfo, 'modelLabel' | 'agentId'>) => `${route.modelLabel} on ${agentNames[route.agentId]}`;

/** A run step's or job's line: "Sonnet 5.5 on Claude Code · UI code · your default agent". */
export const routeLine = (route: RouteInfo) => `${modelOn(route)} · ${roleInfo[route.role].short} · ${route.reason}`;

/** An agent the user can pick models on: installed, reachable, signed in or connected, with models listed. */
export const canPickOn = (agent: AgentInfo) =>
  agent.installed && !agent.error && (agent.auth.state === 'signedIn' || agent.providers.length > 0) && agent.models.length > 0;

const usd = (value: number) =>
  new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 }).format(value);

/** "Free", "Plan" (calls cost quota, not money), "$2 / $10 per M tokens", or null when the catalog doesn't say. */
export function priceText(model: ModelInfo): string | null {
  if (model.free) return 'Free';
  // A plan's price is notional (its calls cost quota, M6b decision 13), so it must never read as pay-per-token.
  if (model.billing === 'plan') return 'Plan';
  if (model.price) return `${usd(model.price.inputPerM)} / ${usd(model.price.outputPerM)} per M tokens`;
  if (model.price === null) return 'Plan';
  return null;
}

/** "1M context", "262K context". */
export function contextText(tokens: number | null | undefined): string | null {
  if (!tokens) return null;
  if (tokens >= 1_000_000) return `${Number((tokens / 1_000_000).toFixed(tokens % 1_000_000 < 50_000 ? 0 : 1))}M context`;
  if (tokens >= 1000) return `${Math.round(tokens / 1000)}K context`;
  return `${tokens} context`;
}

/** Price (or plan) and context, for a picker's option line. */
export const modelFacts = (model: ModelInfo) => [priceText(model), contextText(model.contextTokens)].filter(Boolean).join(' · ');

export const encodePick = (pick: ModelPick) => `${pick.agentId}:${pick.model}`;
export function decodePick(value: string): ModelPick | null {
  const at = value.indexOf(':');
  if (at < 1) return null;
  return { agentId: value.slice(0, at) as AgentId, model: value.slice(at + 1) };
}
export const samePick = (a: ModelPick | null | undefined, b: ModelPick | null | undefined) =>
  (a ?? null) === (b ?? null) || (Boolean(a) && Boolean(b) && a!.agentId === b!.agentId && a!.model === b!.model);

/** A pick in words: its model's name from the agent's list, or its id when the agent no longer lists it. */
export function pickName(pick: ModelPick, agents: AgentInfo[] | null): { model: string; agent: string; listed: boolean } {
  const model = agents?.find((agent) => agent.id === pick.agentId)?.models.find((m) => m.id === pick.model);
  return { model: model?.label ?? pick.model, agent: agentNames[pick.agentId], listed: Boolean(model) };
}

/**
 * What a pipeline's work of one kind runs on, in the order your picks pin it: the pipeline's pick for the role, its
 * pick for all work, then your pick in Settings → Models. Without a pick it's Automatic, named by the app's own
 * automatic pick when it runs on that agent. Wording only: the orchestrator routes the work.
 */
export function roleModelText(
  role: Role,
  models: ModelsState | null,
  agents: AgentInfo[] | null,
  pipeline?: { models?: PipelineSettings['models']; agentId?: AgentId | null } | null,
): { text: string; short: string; pinned: boolean; phrase: string } {
  const own = pipeline?.models?.[role] ?? pipeline?.models?.all ?? null;
  const global = models?.roles.find((row) => row.role === role) ?? null;
  const pick = own ?? global?.pick ?? null;
  if (pick) {
    const name = pickName(pick, agents);
    const text = `${name.model} on ${name.agent}`;
    return { text, short: name.model, pinned: true, phrase: text };
  }
  const auto = global?.auto ?? null;
  const agent = pipeline?.agentId ?? null;
  const kind = roleInfo[role].short.toLowerCase();
  if (agent && auto && agent !== (auto.movedFrom ?? auto.agentId)) {
    return { text: `Automatic on ${agentNames[agent]}`, short: `on ${agentNames[agent]}`, pinned: false, phrase: `${agentNames[agent]}’s automatic pick for ${kind}` };
  }
  if (!auto) return { text: 'Automatic', short: '', pinned: false, phrase: `the automatic pick for ${kind}` };
  return { text: modelOn(auto), short: auto.modelLabel, pinned: false, phrase: modelOn(auto) };
}
