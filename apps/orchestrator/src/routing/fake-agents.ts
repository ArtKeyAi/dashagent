import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { usageLimitError, type AgentAdapter, type AgentSession } from '@dashagent/agents';
import type { AgentEvent, AgentId, ModelInfo, Tiers, UsageLimits } from '@dashagent/types';

/** Test agents for routing (M6b): real-looking model lists, plan readings, and steps that write their outputs. */

export interface FakeTurn {
  agentId: AgentId;
  model: string | null;
  stepId: string;
}

export interface FakeAgent {
  id: AgentId;
  name: string;
  models: ModelInfo[];
  tiers?: Tiers | null;
  /** What a check and a usage read report; tests change it between reads. */
  usage?: UsageLimits | null;
  signedIn?: boolean;
  /** Every turn, in order. */
  seen: FakeTurn[];
  /** Steps whose next turn on this agent ends on the usage limit. */
  limitOn?: Set<string>;
  /** What each turn reports it spent. */
  spend?: { inputTokens: number; outputTokens: number; costUsd: number | null };
}

/** A model as an adapter lists it, on a plan unless told otherwise. */
export function model(id: string, strength: 1 | 2 | 3, more: Partial<ModelInfo> = {}): ModelInfo {
  return { id, label: id.toUpperCase(), description: null, family: id.replace(/-\w+$/, ''), strength, price: { inputPerM: strength, outputPerM: strength * 5 }, free: false, billing: 'plan', ...more };
}

export function fakeAgent(agent: FakeAgent): AgentAdapter {
  return {
    id: agent.id,
    name: agent.name,
    detect: async () => ({ installed: true, path: agent.id, version: '1', source: 'user' as const }),
    inspect: async () => ({
      auth: { state: agent.signedIn === false ? 'signedOut' : 'signedIn', method: null, plan: null },
      providers: [],
      usage: agent.usage ?? null,
      models: agent.models,
    }),
    readUsage: async () => (agent.usage ? { ...agent.usage, checkedAt: Date.now() } : null),
    defaultTiers: () => agent.tiers ?? null,
    installScript: () => null,
    signInScript: () => null,
    async start(_detection, options): Promise<AgentSession> {
      const listeners = new Set<(event: AgentEvent) => void>();
      const emit = (event: AgentEvent) => listeners.forEach((listener) => listener(event));
      let closed = false;
      return {
        agentId: agent.id,
        sessionId: null,
        onEvent(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        async prompt(text) {
          const stepId = /(?:step \d+ of \d+, |the step )"([^"]+)"/.exec(text)?.[1] ?? '?';
          agent.seen.push({ agentId: agent.id, model: options.model, stepId });
          emit({ type: 'started', sessionId: null, model: options.model });
          if (agent.limitOn?.delete(stepId)) {
            emit({ type: 'turnEnd', status: 'failed', error: usageLimitError("You've hit your limit.", Date.now() + 3_600_000) });
            return;
          }
          const files = /Write these files: (.+)\.\n/.exec(text)?.[1]?.split(', ') ?? [];
          for (const file of files) {
            mkdirSync(dirname(join(options.cwd, file)), { recursive: true });
            writeFileSync(join(options.cwd, file), `${stepId}\n`);
          }
          emit({ type: 'text', delta: `Done.\nRESULT: ok - wrote ${files.join(', ') || 'nothing'}` });
          const spend = agent.spend ?? { inputTokens: 100, outputTokens: 10, costUsd: null };
          emit({ type: 'usage', ...spend });
          emit({ type: 'turnEnd', status: 'completed', error: null });
        },
        answer: async () => {},
        setMode: async () => {},
        interrupt: async () => {},
        close: async () => {
          if (closed) return;
          closed = true;
          emit({ type: 'exit', code: 0 });
        },
      };
    },
  };
}

/** Claude Code and Codex on plans, each with a strong, a standard and a fast model. */
export function twoAgents(seen: FakeTurn[]) {
  const claude: FakeAgent = {
    id: 'claude',
    name: 'Claude Code',
    models: [model('opus', 3, { family: 'claude-opus' }), model('sonnet', 2, { family: 'claude-sonnet' }), model('haiku', 1, { family: 'claude-haiku' })],
    tiers: { strong: 'opus', standard: 'sonnet', fast: 'haiku' },
    seen,
  };
  const codex: FakeAgent = {
    id: 'codex',
    name: 'Codex',
    models: [model('gpt-big', 3, { family: 'gpt-astra' }), model('gpt-mid', 2, { family: 'gpt-sol' }), model('gpt-small', 1, { family: 'gpt-luna' })],
    tiers: { strong: 'gpt-big', standard: 'gpt-mid', fast: 'gpt-small' },
    seen,
  };
  return { claude, codex };
}
