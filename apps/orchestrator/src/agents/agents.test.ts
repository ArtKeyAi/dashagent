import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentAdapter, Inspection } from '@dashagent/agents';
import type { AgentInfo, EventOf, OrchestratorEvents } from '@dashagent/types';
import { describe, expect, it } from 'vitest';
import { createActivity } from '../activity';
import { createRouting, type Routing } from '../routing';
import { fakeAgent, twoAgents, type FakeTurn } from '../routing/fake-agents';
import { defaultSettings, type Settings, type SettingsStore } from '../settings';
import { createRegistry } from './registry';
import { createSessions } from './sessions';

function memorySettings(): SettingsStore {
  let current: Settings = defaultSettings();
  return { get: () => current, update: async (change) => (current = change(current)) };
}

/** A fake whose checks wait until the test lets each one end. */
function heldAgent(base: AgentAdapter) {
  const waiting: Array<() => void> = [];
  const adapter: AgentAdapter = {
    ...base,
    async inspect(detection): Promise<Inspection> {
      await new Promise<void>((resolve) => waiting.push(resolve));
      return base.inspect(detection);
    },
  };
  return { adapter, pending: () => waiting.length, release: () => waiting.splice(0).forEach((resolve) => resolve()) };
}

describe('agents', () => {
  it('checks each agent on its own: a slow one holds up no other, and a later check holds up no list', async () => {
    const { claude, codex } = twoAgents([]);
    const slow = heldAgent(fakeAgent(codex));
    const lists: AgentInfo[][] = [];
    const registry = createRegistry([fakeAgent(claude), slow.adapter], memorySettings(), (event) => {
      if (event.name === 'agents.changed') lists.push(event.payload);
    });

    const scan = registry.scan();
    // At once: both marked as being checked. Then Claude Code's check ends while Codex's goes on.
    expect(lists[0]!.map((agent) => agent.checkingSince !== null)).toEqual([true, true]);
    await expect.poll(() => lists.at(-1)!.find((agent) => agent.id === 'claude')!.checkedAt).toBeGreaterThan(0);
    expect(registry.info('codex')).toMatchObject({ checkedAt: 0, models: [] });
    expect(registry.info('codex').checkingSince).not.toBeNull();

    await expect.poll(slow.pending).toBe(1);
    slow.release();
    await scan;
    expect(registry.info('codex')).toMatchObject({ checkingSince: null, models: codex.models });

    // Checked once, an agent checked again doesn't hold up the list: it's the last check's, marked.
    const again = registry.scan();
    const listed = await registry.list();
    expect(listed.find((agent) => agent.id === 'codex')).toMatchObject({ models: codex.models });
    expect(listed.find((agent) => agent.id === 'codex')!.checkingSince).not.toBeNull();
    await expect.poll(slow.pending).toBe(1);
    slow.release();
    await again;
  });

  it("runs an agent's test on the model Settings picks for quick summaries, and names it", async () => {
    const seen: FakeTurn[] = [];
    const { claude } = twoAgents(seen);
    const settings = memorySettings();
    const events: EventOf<OrchestratorEvents>[] = [];
    const emit = (event: EventOf<OrchestratorEvents>) => void events.push(event);
    const registry = createRegistry([fakeAgent(claude)], settings, emit);
    const routing: Routing = createRouting({ registry, settings, dataDir: '', emit });
    await registry.list();
    const dataDir = mkdtempSync(join(tmpdir(), 'dashagent-test-'));
    const sessions = createSessions({ registry, routing: () => routing, dataDir, emit, activity: createActivity(emit) });

    expect(await sessions.start({ agentId: 'claude', mode: 'manual' })).toMatchObject({ model: 'HAIKU' });
    await expect.poll(() => seen.map((turn) => turn.model)).toEqual(['haiku']);
  });
});
