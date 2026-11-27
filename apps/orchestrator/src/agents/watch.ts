import type { AgentAdapter, AgentSession } from '@dashagent/agents';
import type { AgentEvent, AgentId } from '@dashagent/types';

/**
 * M6b: one place that sees every session the app starts (runs, edits, suggestions, imports, learning, chats, tests),
 * without a change at the call sites: plan readings, usage-limit failures and what each turn spent.
 */

/** One turn's usage, for the spend sum. */
export interface TurnSpend {
  /** The model the session was started on, else the one the agent reported. */
  model: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  costUsd: number | null;
  /** The prompt's and the reply's length, for an estimate when the agent reports no tokens. */
  textChars: number;
}

export interface SessionWatch {
  limits(agentId: AgentId, usage: Extract<AgentEvent, { type: 'limits' }>['usage']): void;
  /** A turn that failed, with the agent's error text (a usage limit carries the `[usage_limit]` marker). */
  failed(agentId: AgentId, error: string | null): void;
  turn(agentId: AgentId, spend: TurnSpend): void;
}

const add = (total: number | null, value: number | null) => (value === null ? total : (total ?? 0) + value);

/**
 * The session as the caller gets it, with every event seen once. The adapters hand queued events to the first
 * `onEvent` subscriber (OpenCode, ACP), so nothing listens until the caller does: its first `onEvent` attaches one
 * listener that notes the event, then passes it to the caller's listeners. Everything else is the session's own, so its
 * live getters (`sessionId`) keep working.
 */
export function watchSession(session: AgentSession, model: string | null, watch: SessionWatch): AgentSession {
  const listeners = new Set<(event: AgentEvent) => void>();
  let attached = false;
  let reported: string | null = null;
  let spend: TurnSpend = { model, inputTokens: null, outputTokens: null, costUsd: null, textChars: 0 };

  const note = (event: AgentEvent) => {
    switch (event.type) {
      case 'started':
        reported = event.model;
        break;
      case 'text':
        spend.textChars += event.delta.length;
        break;
      case 'usage':
        spend.inputTokens = add(spend.inputTokens, event.inputTokens);
        spend.outputTokens = add(spend.outputTokens, event.outputTokens);
        spend.costUsd = add(spend.costUsd, event.costUsd);
        break;
      case 'limits':
        watch.limits(session.agentId, event.usage);
        break;
      case 'turnEnd':
        if (event.status === 'failed') watch.failed(session.agentId, event.error);
        watch.turn(session.agentId, { ...spend, model: model ?? reported });
        spend = { model, inputTokens: null, outputTokens: null, costUsd: null, textChars: 0 };
        break;
    }
  };

  const onEvent: AgentSession['onEvent'] = (listener) => {
    listeners.add(listener);
    if (!attached) {
      attached = true;
      session.onEvent((event) => {
        try {
          note(event);
        } catch (error) {
          console.error('[orchestrator] Watching a session failed:', error);
        }
        for (const each of [...listeners]) {
          try {
            each(event);
          } catch (error) {
            console.error('[agents] An event listener failed:', error);
          }
        }
      });
    }
    return () => listeners.delete(listener);
  };
  const prompt: AgentSession['prompt'] = (text) => {
    spend.textChars += text.length;
    return session.prompt(text);
  };

  return new Proxy(session, {
    get(target, property) {
      if (property === 'onEvent') return onEvent;
      if (property === 'prompt') return prompt;
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
}

/** The adapter with every session it starts watched. */
export function watchAdapter(adapter: AgentAdapter, watch: SessionWatch): AgentAdapter {
  const start: AgentAdapter['start'] = async (detection, options) => watchSession(await adapter.start(detection, options), options.model, watch);
  return new Proxy(adapter, {
    get(target, property) {
      if (property === 'start') return start;
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
}
