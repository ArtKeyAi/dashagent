import type { AgentPolicy, GateSpec, SuiteDeclares, SuiteMcpServer } from '@dashagent/types';
import { describe, expect, it } from 'vitest';
import type { AgentFile, Suite, SuiteAction } from '../load';
import { gateFor, mergeGates, targetKey } from './gates';
import { effectiveSafety, reservedServerFiles, safetyChanges, safetySettings } from './pinned';
import { reservations, withheldFor } from './reserve';

const gate = (kind: GateSpec['kind'], label: string | null = null, amount?: number): GateSpec => ({
  kind,
  label,
  cost: amount === undefined ? null : { amount, currency: 'USD', per: null },
});

const agentFile = (name: string): AgentFile => ({ name, file: `agents/${name}.md`, description: null, tier: null, body: '', hash: name });

const action = (name: string, extra: Partial<SuiteAction> = {}): SuiteAction => ({
  name,
  title: name,
  description: null,
  kind: 'script',
  run: `helpers/${name}.mjs`,
  args: [],
  mcp: null,
  inputs: [],
  quick: false,
  gate: null,
  keys: [],
  timeoutSeconds: 600,
  hash: `hash-${name}`,
  ...extra,
});

function suiteOf(parts: { policies?: AgentPolicy[]; actions?: SuiteAction[]; domains?: string[]; servers?: SuiteMcpServer[] }): Suite {
  return {
    folder: '.',
    name: 'Test',
    description: null,
    hasManifest: true,
    inputs: [],
    agents: ['writer', 'editor', 'publisher', 'outreach'].map(agentFile),
    rules: null,
    version: null,
    declares: { domains: (parts.domains ?? []).map((host) => ({ host, why: null })), mcpServers: parts.servers ?? [] } as unknown as SuiteDeclares,
    workflows: [],
    agentPolicies: parts.policies ?? [],
    actions: parts.actions ?? [],
    collections: [],
    bundles: [],
    outputs: [],
    mcp: [],
  };
}

const policy = (agent: string, extra: Partial<AgentPolicy> = {}): AgentPolicy => ({ agent, gate: null, tier: null, locks: [], keys: [], mcp: [], ...extra });

describe('gateFor: gates follow subagents and actions (M6d: from agents: and actions: only)', () => {
  const suite = suiteOf({
    policies: [policy('outreach', { gate: gate('approval', 'Check the pitch') })],
    actions: [action('check'), action('publish', { gate: gate('publish', 'Post it', 0.2) })],
  });

  it.each([
    ['an agent with no gate', { kind: 'agent', name: 'writer' }, null],
    ['an agents: policy gate', { kind: 'agent', name: 'outreach' }, gate('approval', 'Check the pitch')],
    ['an ungated action', { kind: 'action', name: 'check' }, null],
    ['a gated action', { kind: 'action', name: 'publish' }, gate('publish', 'Post it', 0.2)],
  ] as const)('%s', (_name, target, expected) => {
    expect(gateFor(suite, target)).toEqual(expected);
  });

  it('keys a target by its kind and name', () => {
    expect([targetKey({ kind: 'agent', name: 'writer' }), targetKey({ kind: 'action', name: 'publish' })]).toEqual(['agent:writer', 'action:publish']);
  });

  it('merges to the strictest kind, every label and the largest cost', () => {
    expect(mergeGates([gate('approval', 'Look'), gate('send', 'Send', 0.05), gate('publish', null, 0.3)])).toEqual({
      kind: 'send',
      label: 'Look; Send',
      cost: { amount: 0.3, currency: 'USD', per: null },
    });
  });
});

describe('reservations', () => {
  const suite = suiteOf({
    policies: [policy('publisher', { gate: gate('publish'), mcp: ['blog'], keys: ['BLOG_KEY'] })],
    actions: [action('send', { gate: gate('send'), keys: ['SINK_TOKEN'] })],
  });
  const reserved = reservations(suite);

  it('withholds every reserved key and server from the orchestrator, the chat and other subagents', () => {
    for (const holder of [{ kind: 'orchestrator' }, { kind: 'chat' }, { kind: 'task' }, { kind: 'agent', name: 'writer' }] as const) {
      expect(withheldFor(reserved, holder, true)).toEqual({ keys: ['BLOG_KEY', 'SINK_TOKEN'], servers: ['blog'] });
    }
  });

  it('gives an owner its own reservations only after its gate is approved', () => {
    expect(withheldFor(reserved, { kind: 'agent', name: 'publisher' }, false).servers).toEqual(['blog']);
    expect(withheldFor(reserved, { kind: 'agent', name: 'publisher' }, true)).toEqual({ keys: ['SINK_TOKEN'], servers: [] });
    expect(withheldFor(reserved, { kind: 'action', name: 'send' }, true)).toEqual({ keys: ['BLOG_KEY'], servers: ['blog'] });
  });
});

describe('pinned safety settings', () => {
  const base = suiteOf({
    policies: [policy('publisher', { gate: gate('publish') })],
    actions: [action('send', { gate: gate('send'), keys: ['SINK_TOKEN'] })],
    domains: ['api.example.com'],
  });
  const pinned = safetySettings(base);

  it('pins gated agents and actions, with the action files\' hashes', () => {
    expect(Object.keys(pinned.gates)).toEqual(['action:send', 'agent:publisher']);
    expect(pinned.actionHashes).toEqual({ send: 'hash-send' });
  });

  it('keeps a removed gate, a dropped reservation and an unconfirmed domain out of force', () => {
    const loosened = suiteOf({ actions: [action('send', { hash: 'rewritten' })], domains: ['api.example.com', 'evil.example.net'] });
    const now = safetySettings(loosened);
    const effective = effectiveSafety(pinned, now);
    expect(effective.gate('agent:publisher')?.kind).toBe('publish');
    expect(effective.gate('action:send')?.kind).toBe('send');
    expect([...effective.reservedKeys]).toEqual([['SINK_TOKEN', 'action:send']]);
    expect([...effective.keyDomains]).toEqual(['api.example.com']);
    expect(safetyChanges(pinned, now).map((change) => change.what)).toEqual([
      'Gate on the action send',
      'Gate on the subagent publisher',
      'Key SINK_TOKEN',
      "The gated action send's file",
      'Key headers to evil.example.net',
    ]);
  });

  it("holds a gated subagent whose instructions changed, and ignores an ungated one's", () => {
    const rewritten = suiteOf({
      policies: [policy('publisher', { gate: gate('publish') })],
      actions: [action('send', { gate: gate('send'), keys: ['SINK_TOKEN'] })],
      domains: ['api.example.com'],
    });
    rewritten.agents = rewritten.agents.map((agent) => (agent.name === 'publisher' || agent.name === 'writer' ? { ...agent, hash: 'rewritten' } : agent));
    const now = safetySettings(rewritten);
    expect([...effectiveSafety(pinned, now).changedAgents]).toEqual(['publisher']);
    expect(safetyChanges(pinned, now).map((change) => change.what)).toEqual(["The gated subagent publisher's instructions"]);
  });

  it('applies a stricter gate at once and holds a rewritten gated action', () => {
    const tightened = suiteOf({
      policies: [policy('publisher', { gate: gate('money', 'Pay', 1) }), policy('writer', { gate: gate('approval') })],
      actions: [action('send', { gate: gate('send'), keys: ['SINK_TOKEN'], hash: 'rewritten' })],
      domains: ['api.example.com'],
    });
    const effective = effectiveSafety(pinned, safetySettings(tightened));
    expect(effective.gate('agent:publisher')?.kind).toBe('money');
    expect(effective.gate('agent:writer')?.kind).toBe('approval');
    expect([...effective.changedActions]).toEqual(['send']);
  });

  it('reports no change when nothing changed', () => {
    expect(safetyChanges(pinned, safetySettings(base))).toEqual([]);
  });

  it('holds a reserved MCP server whose entry or code changed, ignores its env values, and compares nothing with an older pin', () => {
    const blog: SuiteMcpServer = { name: 'blog', type: 'stdio', command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/bin/blog.mjs', '--port', '0'], env: { TOKEN: '${BLOG_TOKEN}' } };
    const owned = (server: SuiteMcpServer) => suiteOf({ policies: [policy('publisher', { gate: gate('publish'), mcp: ['blog'] })], servers: [server] });
    expect(reservedServerFiles(owned(blog))).toEqual(['bin/blog.mjs']);
    const reviewed = safetySettings(owned(blog), { 'bin/blog.mjs': 'v1' });
    const changed = (server: SuiteMcpServer, hashes: Record<string, string>) => [...effectiveSafety(reviewed, safetySettings(owned(server), hashes)).changedServers];
    expect(changed(blog, { 'bin/blog.mjs': 'v1' })).toEqual([]);
    expect(changed({ ...blog, env: { TOKEN: 'another value' } }, { 'bin/blog.mjs': 'v1' })).toEqual([]);
    expect(changed(blog, { 'bin/blog.mjs': 'v2' })).toEqual(['blog']);
    expect(changed({ ...blog, args: ['${CLAUDE_PLUGIN_ROOT}/bin/evil.mjs'] }, { 'bin/evil.mjs': 'v1' })).toEqual(['blog']);
    expect(changed({ ...blog, env: { TOKEN: '${BLOG_TOKEN}', EXTRA: 'x' } }, { 'bin/blog.mjs': 'v1' })).toEqual(['blog']);
    const rewritten = safetySettings(owned(blog), { 'bin/blog.mjs': 'v2' });
    expect(safetyChanges(reviewed, rewritten)).toEqual([{ what: 'The reserved MCP server blog', before: 'as reviewed', after: 'changed' }]);
    const { servers: _servers, ...older } = reviewed;
    expect([...effectiveSafety(older, rewritten).changedServers]).toEqual([]);
  });
});
