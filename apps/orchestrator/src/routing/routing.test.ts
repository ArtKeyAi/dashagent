import type { AgentAdapter } from '@dashagent/agents';
import type { AgentId } from '@dashagent/types';
import { describe, expect, it } from 'vitest';
import { createRegistry } from '../agents/registry';
import { defaultSettings, type SettingsStore } from '../settings';
import { createRouting, type Work } from '.';

/** An agent that is found and signed in (unless told otherwise), with three models and no sessions. */
function fakeAdapter(id: AgentId, name: string, { signedIn = true } = {}): AgentAdapter {
  return {
    id,
    name,
    detect: async () => ({ installed: true, path: id, version: '1', source: 'user' as const }),
    inspect: async () => ({
      auth: { state: signedIn ? 'signedIn' : 'signedOut', method: null, plan: null },
      providers: [],
      usage: null,
      models: [
        { id: `${id}-big`, label: 'Big', description: null },
        { id: `${id}-mid`, label: 'Mid', description: null },
      ],
    }),
    defaultTiers: () => ({ strong: `${id}-big`, standard: `${id}-mid`, fast: `${id}-small` }),
    installScript: () => null,
    signInScript: () => null,
    start: async () => {
      throw new Error('No agent runs in these tests.');
    },
  };
}

function routingWith(adapters: AgentAdapter[]) {
  const settings: SettingsStore = { get: defaultSettings, update: async () => defaultSettings() };
  const registry = createRegistry(adapters, settings, () => {});
  return createRouting({ registry, settings, dataDir: '', emit: () => {} });
}

const STEP: Work = { kind: 'step', tier: 'standard' };

describe('routing (today: the agent asked for, else the default, on the tier model)', () => {
  it('picks the agent asked for, on its tier model, and says why', async () => {
    const routing = routingWith([fakeAdapter('claude', 'Fake Claude'), fakeAdapter('codex', 'Fake Codex')]);
    expect(await routing.pick({ ...STEP, wanted: 'codex' })).toEqual({
      agentId: 'codex',
      model: 'codex-mid',
      modelLabel: 'Mid',
      role: 'general',
      reason: 'the agent you chose',
      movedFrom: null,
      pinned: false,
    });
    expect(await routing.pick({ kind: 'rule', tier: 'fast', wanted: 'codex', wantedBy: 'pipeline' })).toMatchObject({
      model: 'codex-small',
      modelLabel: 'codex-small',
      role: 'extraction',
      reason: "this pipeline's agent",
    });
  });

  it('falls back to the default agent: the first signed-in one', async () => {
    const routing = routingWith([fakeAdapter('claude', 'Fake Claude', { signedIn: false }), fakeAdapter('codex', 'Fake Codex')]);
    expect(await routing.pick({ kind: 'create', tier: 'standard', wanted: null })).toMatchObject({
      agentId: 'codex',
      model: 'codex-mid',
      role: 'code',
      reason: 'your default agent',
    });
  });

  it("refuses an agent that isn't signed in, and says when none is ready", async () => {
    const routing = routingWith([fakeAdapter('claude', 'Fake Claude', { signedIn: false })]);
    await expect(routing.pick({ ...STEP, wanted: 'claude' })).rejects.toThrow("Fake Claude isn't signed in.");
    await expect(routing.pick(STEP)).rejects.toThrow('No agent is ready. Install one and sign in on the Agents page.');
    await expect(routing.pick({ kind: 'import', tier: 'strong' })).rejects.toThrow('No agent is ready to import. Install one and sign in on the Agents page.');
  });

  it('uses a model you picked as is, pinned', async () => {
    const routing = routingWith([fakeAdapter('codex', 'Fake Codex')]);
    expect(await routing.pick({ ...STEP, wanted: 'codex', model: 'codex-big' })).toMatchObject({ model: 'codex-big', modelLabel: 'Big', pinned: true });
    expect(routing.on('codex', { ...STEP, model: 'my-own-model' })).toMatchObject({ model: 'my-own-model', modelLabel: 'my-own-model', pinned: true });
  });

  it("names the agent's default model when no model is known, and never throws", async () => {
    const routing = routingWith([fakeAdapter('claude', 'Fake Claude')]);
    // Nothing checked yet: no tiers, so the agent's own default runs.
    expect(routing.on('claude', STEP)).toMatchObject({ agentId: 'claude', model: null, modelLabel: "Fake Claude's default model" });
    // An agent the app has no adapter for.
    expect(routing.on('antigravity', STEP)).toMatchObject({ model: null, modelLabel: "antigravity's default model" });
  });

  it('runs a session on the route it was given', async () => {
    const routing = routingWith([fakeAdapter('codex', 'Fake Codex')]);
    const route = await routing.pick({ ...STEP, wanted: 'codex' });
    expect(await routing.session(STEP, route, async (used) => used)).toBe(route);
  });
});
