import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { EventOf, OrchestratorEvents } from '@dashagent/types';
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

describe('agents', () => {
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
