import { randomUUID } from 'node:crypto';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { AgentSession } from '@dashagent/agents';
import type { AgentId, PermissionMode, RequestAnswer } from '@dashagent/types';
import type { Activity } from '../activity';
import type { Emit } from '../handlers';
import type { Routing } from '../routing';
import type { Registry } from './registry';

/** A harmless prompt that needs one permission: writing a file inside the test folder. */
export const TEST_PROMPT =
  'Create a file named hello.txt in the current folder containing exactly the text "ok". Then reply with one short sentence.';

interface Running {
  agentId: AgentId;
  session: AgentSession;
}

/**
 * Test sessions: one prompt in a fixed scratch folder per agent, on the model Settings → Models picks for quick
 * summaries on that agent (its fastest, unless the user pinned another of its models).
 * Each one streams its events to the app and ends its agent process when the turn is over.
 */
export function createSessions({
  registry,
  routing,
  dataDir,
  emit,
  activity,
}: {
  registry: Registry;
  routing: () => Routing;
  dataDir: string;
  emit: Emit;
  activity: Activity;
}) {
  const running = new Map<string, Running>();

  function get(sessionId: string): Running {
    const found = running.get(sessionId);
    if (!found) throw new Error('That session has ended.');
    return found;
  }

  async function start({ agentId, mode, prompt }: { agentId: AgentId; mode: PermissionMode; prompt?: string }) {
    const detection = registry.detection(agentId) ?? (await registry.rescan(agentId), registry.detection(agentId));
    if (!detection?.installed) throw new Error(`${registry.info(agentId).name} isn't installed.`);

    // A fixed folder per agent: the same place every time, emptied of the last test's file.
    const cwd = join(dataDir, 'test', agentId);
    await mkdir(cwd, { recursive: true });
    await rm(join(cwd, 'hello.txt'), { force: true });

    const route = routing().on(agentId, { kind: 'test', tier: 'fast', role: 'summary', wanted: agentId });
    // As lean as the agent allows for a one-line task: no history, and no shell or web tools. For Claude Code that
    // leaves out most of the tool definitions it sends with every step (its MCP servers, plugins and CLAUDE.md are off
    // in every session); the other agents have nothing to leave out.
    const session = await registry
      .adapter(agentId)
      .start(detection, { cwd, mode, model: route.model, effort: route.effort ?? null, persist: false, shell: false });
    const sessionId = randomUUID();
    running.set(sessionId, { agentId, session });
    const done = activity.start({ kind: 'test', agentId, suiteId: null, label: `Testing ${registry.info(agentId).name}`, modelLabel: route.modelLabel });
    session.onEvent((event) => {
      emit({ name: 'session.event', payload: { sessionId, agentId, event } });
      if (event.type === 'exit') {
        running.delete(sessionId);
        done();
      }
    });

    void session
      .prompt(prompt ?? TEST_PROMPT)
      .catch((error: unknown) => {
        emit({ name: 'session.event', payload: { sessionId, agentId, event: { type: 'error', message: (error as Error).message } } });
      })
      .finally(() => session.close());
    return { sessionId, model: route.modelLabel };
  }

  return {
    start,
    async answer({ sessionId, requestId, answer }: { sessionId: string; requestId: string; answer: RequestAnswer }) {
      await get(sessionId).session.answer(requestId, answer);
      return {};
    },
    async stop({ sessionId }: { sessionId: string }) {
      const { session } = get(sessionId);
      await session.interrupt().catch(() => {});
      await session.close();
      return {};
    },
    /** Ends every agent process this app started, for shutdown. */
    async closeAll() {
      await Promise.all([...running.values()].map(({ session }) => session.close().catch(() => {})));
      running.clear();
    },
  };
}
