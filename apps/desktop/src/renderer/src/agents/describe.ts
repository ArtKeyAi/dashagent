import type { AgentAuth, AgentId, AgentInfo, DownloadProgress } from '@dashagent/types';
import { type StatusTone } from '@dashagent/ui';

/** The one primary action an agent row offers in its current state. */
export type RowAction = 'install' | 'signIn' | 'connect' | 'use' | 'recheck';

export const actionLabel: Record<RowAction, string> = {
  install: 'Install',
  signIn: 'Sign in',
  connect: 'Connect',
  use: 'Use',
  recheck: 'Check again',
};

export interface AgentDisplay {
  tone: StatusTone;
  label: string;
  /** Plan and sign-in method, or a hint for the next step. */
  detail: string | null;
  action: RowAction | null;
  /** Signed in or connected: it can run a test and become the default. */
  ready: boolean;
}

const downloading = (download: DownloadProgress | null) =>
  download?.state === 'downloading' || download?.state === 'verifying';

/** What a row shows for an agent: status, its detail and the one primary action, in precedence order. */
export function describeAgent(agent: AgentInfo, download: DownloadProgress | null): AgentDisplay {
  if (downloading(download)) {
    return { tone: 'idle', label: download?.state === 'verifying' ? 'Verifying' : 'Downloading', detail: null, action: null, ready: false };
  }
  if (agent.error) return { tone: 'failed', label: 'Check failed', detail: null, action: 'recheck', ready: false };
  if (!agent.installed) {
    const failed = download?.state === 'failed';
    return {
      tone: failed ? 'failed' : 'idle',
      label: failed ? 'Download failed' : 'Not installed',
      detail: agent.id === 'opencode' ? 'Installs a private copy for Dashagent' : null,
      action: 'install',
      ready: false,
    };
  }
  // The private OpenCode runs only on keys the user connects; there is nothing to sign in to.
  if (agent.source === 'private' && agent.providers.length === 0) {
    return { tone: 'idle', label: 'No provider connected', detail: 'Connect a provider key to use it', action: 'connect', ready: false };
  }
  if (agent.auth.state === 'signedOut' && agent.providers.length === 0) {
    return { tone: 'idle', label: 'Signed out', detail: null, action: 'signIn', ready: false };
  }
  const signedIn = agent.auth.state === 'signedIn';
  const ready = signedIn || agent.providers.length > 0;
  return {
    tone: ready ? 'running' : 'idle',
    label: signedIn ? 'Signed in' : ready ? 'Connected' : 'Installed',
    detail: ready ? planDetail(agent.auth) : "Sign-in couldn't be checked",
    action: agent.isDefault ? null : 'use',
    ready,
  };
}

/**
 * Sign-in methods the adapters report, in plain words: Claude Code's `claude auth status` (`oauth_token` is a long-lived
 * token, such as one from `claude setup-token`) and Codex's account types. OpenCode's "providers" and "keys" say nothing
 * the row doesn't already show. An id not listed here is left out rather than shown raw.
 */
const methodNames: Record<string, string | null> = {
  'claude.ai': 'claude.ai',
  oauth_token: 'Sign-in token',
  api_key: 'API key',
  chatgpt: 'ChatGPT',
  'api key': 'API key',
  'amazon bedrock': 'Amazon Bedrock',
  providers: null,
  keys: null,
};

function planDetail(auth: AgentAuth): string | null {
  const plan = auth.plan ? auth.plan.charAt(0).toUpperCase() + auth.plan.slice(1) : null;
  const method = auth.method && Object.hasOwn(methodNames, auth.method) ? methodNames[auth.method] : null;
  return [plan, method].filter(Boolean).join(' · ') || null;
}

/** Without a default agent, the first row that can move the user forward gets the screen's one primary button. */
export function recommendedAgent(agents: AgentInfo[], displays: Map<AgentId, AgentDisplay>): AgentId | null {
  if (agents.some((agent) => agent.isDefault)) return null;
  return agents.find((agent) => displays.get(agent.id)?.action !== 'recheck' && displays.get(agent.id)?.action)?.id ?? null;
}

/** Model providers by id, in the words their owners use. */
const providerNames: Record<string, string> = {
  openrouter: 'OpenRouter',
  zai: 'Z.ai',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  google: 'Google',
  github: 'GitHub Copilot',
  'github-copilot': 'GitHub Copilot',
  opencode: 'OpenCode Zen',
  'opencode-go': 'OpenCode Go',
};

/** A known provider's name, or the id turned into words ("my-provider" becomes "My provider"). */
export function providerName(id: string): string {
  const known = providerNames[id];
  if (known) return known;
  const words = id.replace(/[-_]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Which providers each agent can be connected to with a stored key. */
export function connectableProviders(agentId: AgentId): string[] {
  if (agentId === 'opencode') return ['openrouter', 'zai', 'openai'];
  if (agentId === 'codex') return ['openai'];
  return [];
}

export function suggestedKeyName(provider: string): string {
  return `${provider.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_API_KEY`;
}
