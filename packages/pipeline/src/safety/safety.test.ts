import type { AgentPolicy, GateSpec, PipelineDeclares, PipelineMcpServer } from '@dashagent/types';
import { describe, expect, it } from 'vitest';
import type { AgentFile, DeclaredStep, Pipeline, PipelineScript, Workflow } from '../load';
import { gateFor, gateHolds, mergeGates, targetKey } from './gates';
import { effectiveSafety, fingerprintOf, reservedServerFiles, safetyChanges, safetySettings } from './pinned';
import { reservations, withheldFor } from './reserve';

const gate = (kind: GateSpec['kind'], label: string | null = null, amount?: number): GateSpec => ({
  kind,
  label,
  cost: amount === undefined ? null : { amount, currency: 'USD', per: null },
});

const step = (id: string, extra: Partial<DeclaredStep> = {}): DeclaredStep => ({
  id,
  agent: id,
  script: null,
  tier: 'fast',
  gate: null,
  outputs: [],
  locks: [],
  spec: '{}',
  enabled: true,
  ...extra,
});

const workflow = (id: string, steps: DeclaredStep[]): Workflow => ({
  id,
  title: id,
  description: null,
  kind: 'steps',
  inputs: [],
  steps: steps.filter((item) => item.enabled),
  allSteps: steps,
  instructions: null,
  agents: [],
  tier: null,
  maxTurns: null,
  outputs: [],
});

const agentFile = (name: string): AgentFile => ({ name, file: `agents/${name}.md`, description: null, tier: null, body: '', hash: name });

const script = (name: string, extra: Partial<PipelineScript> = {}): PipelineScript => ({
  name,
  path: `scripts/${name}.mjs`,
  title: name,
  gate: null,
  keys: [],
  timeoutSeconds: 600,
  hash: `hash-${name}`,
  args: [],
  ...extra,
});

function pipelineOf(parts: { steps?: DeclaredStep[]; workflows?: Workflow[]; policies?: AgentPolicy[]; scripts?: PipelineScript[]; domains?: string[]; servers?: PipelineMcpServer[] }): Pipeline {
  const steps = parts.steps ?? [];
  return {
    folder: '.',
    name: 'Test',
    description: null,
    hasManifest: true,
    declaredRunner: null,
    coordinator: null,
    inputs: [],
    steps: steps.filter((item) => item.enabled),
    allSteps: steps,
    agents: ['writer', 'editor', 'publisher', 'outreach'].map(agentFile),
    rules: null,
    version: null,
    declares: { domains: (parts.domains ?? []).map((host) => ({ host, why: null })), mcpServers: parts.servers ?? [] } as unknown as PipelineDeclares,
    workflows: [workflow('default', steps), ...(parts.workflows ?? [])],
    agentPolicies: parts.policies ?? [],
    scripts: parts.scripts ?? [],
    collections: [],
  };
}

const policy = (agent: string, extra: Partial<AgentPolicy> = {}): AgentPolicy => ({ agent, gate: null, tier: null, locks: [], keys: [], mcp: [], ...extra });

describe('gateFor: gates follow subagents and scripts, not positions', () => {
  const publishStep = step('publisher', { gate: gate('publish', 'Publish', 0.1) });
  const pipeline = pipelineOf({
    steps: [step('writer'), publishStep],
    workflows: [
      workflow('pitch', [step('outreach'), step('send', { agent: 'send', script: { ref: 'scripts/send.mjs', args: [] }, gate: gate('send', 'Send') })]),
    ],
    policies: [policy('outreach', { gate: gate('approval', 'Check the pitch') })],
    scripts: [script('send'), script('publish', { gate: gate('publish', 'Post it', 0.2) })],
  });

  it.each([
    ['a step gate lifted onto its agent', { kind: 'agent', name: 'publisher' }, gate('publish', 'Publish', 0.1)],
    ['an agent with no gate anywhere', { kind: 'agent', name: 'writer' }, null],
    ['an agents: policy gate', { kind: 'agent', name: 'outreach' }, gate('approval', 'Check the pitch')],
    ['a script step gate, found by path', { kind: 'script', ref: 'scripts/send.mjs' }, gate('send', 'Send')],
    ['the same script by its declared name', { kind: 'script', ref: 'send' }, gate('send', 'Send')],
    ['a scripts: gate', { kind: 'script', ref: 'scripts/publish.mjs' }, gate('publish', 'Post it', 0.2)],
  ] as const)('%s', (_name, target, expected) => {
    expect(gateFor(pipeline, target)).toEqual(expected);
  });

  it('keys a script by its declared name whether named or given by path', () => {
    expect(targetKey(pipeline, { kind: 'script', ref: 'scripts/send.mjs' })).toBe('script:send');
    expect(targetKey(pipeline, { kind: 'script', ref: 'scripts/other.mjs' })).toBe('script:scripts/other.mjs');
  });

  it('merges to the strictest kind, every label and the largest cost', () => {
    expect(mergeGates([gate('approval', 'Look'), gate('send', 'Send', 0.05), gate('publish', null, 0.3)])).toEqual({
      kind: 'send',
      label: 'Look; Send',
      cost: { amount: 0.3, currency: 'USD', per: null },
    });
  });

  it('always-ask kinds hold unless always-ask is off; approval always holds', () => {
    expect([gateHolds(gate('publish'), true), gateHolds(gate('publish'), false), gateHolds(gate('approval'), false), gateHolds(null, true)]).toEqual([
      true,
      false,
      true,
      false,
    ]);
  });
});

describe('turned off steps (M6)', () => {
  const notify = (enabled: boolean) => step('notify', { agent: 'notify', script: { ref: 'bin/notify.mjs', args: [] }, gate: gate('send', 'Notify'), enabled });
  const withSteps = (enabled: boolean) =>
    pipelineOf({
      steps: [step('writer'), step('publisher', { gate: gate('publish', 'Publish', 0.1), enabled })],
      workflows: [workflow('pitch', [step('outreach'), notify(enabled)])],
    });
  const on = withSteps(true);
  const off = withSteps(false);

  it.each([
    ['a gated agent step', { kind: 'agent', name: 'publisher' }, gate('publish', 'Publish', 0.1)],
    ['an undeclared gated script step, by path', { kind: 'script', ref: 'bin/notify.mjs' }, gate('send', 'Notify')],
  ] as const)('still gate: %s', (_name, target, expected) => {
    expect(off.steps.map((item) => item.id)).toEqual(['writer']);
    expect(gateFor(on, target)).toEqual(expected);
    expect(gateFor(off, target)).toEqual(expected);
  });

  it('leave the safety settings and their fingerprint unchanged', () => {
    const hashes = { 'bin/notify.mjs': 'v1' };
    expect(safetySettings(off, hashes).scriptHashes).toEqual({ 'bin/notify.mjs': 'v1' });
    expect(fingerprintOf(safetySettings(off, hashes))).toBe(fingerprintOf(safetySettings(on, hashes)));
  });
});

describe('reservations', () => {
  const pipeline = pipelineOf({
    steps: [step('publisher')],
    policies: [policy('publisher', { gate: gate('publish'), mcp: ['blog'], keys: ['BLOG_KEY'] })],
    scripts: [script('send', { gate: gate('send'), keys: ['SINK_TOKEN'] })],
  });
  const reserved = reservations(pipeline);

  it('withholds every reserved key and server from the orchestrator, the chat and other subagents', () => {
    for (const holder of [{ kind: 'orchestrator' }, { kind: 'chat' }, { kind: 'task' }, { kind: 'agent', name: 'writer' }] as const) {
      expect(withheldFor(pipeline, reserved, holder, true)).toEqual({ keys: ['BLOG_KEY', 'SINK_TOKEN'], servers: ['blog'] });
    }
  });

  it("gives an owner its own reservations only after its gate is approved", () => {
    expect(withheldFor(pipeline, reserved, { kind: 'agent', name: 'publisher' }, false).servers).toEqual(['blog']);
    expect(withheldFor(pipeline, reserved, { kind: 'agent', name: 'publisher' }, true)).toEqual({ keys: ['SINK_TOKEN'], servers: [] });
    expect(withheldFor(pipeline, reserved, { kind: 'script', ref: 'scripts/send.mjs' }, true)).toEqual({ keys: ['BLOG_KEY'], servers: ['blog'] });
  });
});

describe('pinned safety settings', () => {
  const base = pipelineOf({
    steps: [step('publisher', { gate: gate('publish') })],
    scripts: [script('send', { gate: gate('send'), keys: ['SINK_TOKEN'] })],
    domains: ['api.example.com'],
  });
  const pinned = safetySettings(base);

  it('keeps a removed gate, a dropped reservation and an unconfirmed domain out of force', () => {
    const loosened = pipelineOf({
      steps: [step('publisher')],
      scripts: [script('send', { hash: 'rewritten' })],
      domains: ['api.example.com', 'evil.example.net'],
    });
    const now = safetySettings(loosened);
    const effective = effectiveSafety(pinned, now);
    expect(effective.gate('agent:publisher')?.kind).toBe('publish');
    expect(effective.gate('script:send')?.kind).toBe('send');
    expect([...effective.reservedKeys]).toEqual([['SINK_TOKEN', 'script:send']]);
    expect([...effective.keyDomains]).toEqual(['api.example.com']);
    expect(safetyChanges(pinned, now).map((change) => change.what)).toEqual([
      'Gate on the subagent publisher',
      'Gate on the script send',
      'Key SINK_TOKEN',
      'The gated script scripts/send.mjs',
      'Key headers to evil.example.net',
    ]);
  });

  it("holds a gated subagent whose instructions changed, and ignores an ungated one's", () => {
    const rewritten = pipelineOf({
      steps: [step('publisher', { gate: gate('publish') })],
      scripts: [script('send', { gate: gate('send'), keys: ['SINK_TOKEN'] })],
      domains: ['api.example.com'],
    });
    rewritten.agents = rewritten.agents.map((agent) => (agent.name === 'publisher' || agent.name === 'writer' ? { ...agent, hash: 'rewritten' } : agent));
    const now = safetySettings(rewritten);
    expect([...effectiveSafety(pinned, now).changedAgents]).toEqual(['publisher']);
    expect(safetyChanges(pinned, now).map((change) => change.what)).toEqual(["The gated subagent publisher's instructions"]);
  });

  it('applies a stricter gate at once and holds a rewritten gated script', () => {
    const tightened = pipelineOf({
      steps: [step('publisher', { gate: gate('money', 'Pay', 1) }), step('writer', { gate: gate('approval') })],
      scripts: [script('send', { gate: gate('send'), keys: ['SINK_TOKEN'], hash: 'rewritten' })],
      domains: ['api.example.com'],
    });
    const effective = effectiveSafety(pinned, safetySettings(tightened));
    expect(effective.gate('agent:publisher')?.kind).toBe('money');
    expect(effective.gate('agent:writer')?.kind).toBe('approval');
    expect([...effective.changedScripts]).toEqual(['scripts/send.mjs']);
  });

  it('reports no change when nothing changed', () => {
    expect(safetyChanges(pinned, safetySettings(base))).toEqual([]);
  });

  it("holds a reserved MCP server whose entry or code changed, ignores its env values, and compares nothing with an older pin", () => {
    const blog: PipelineMcpServer = { name: 'blog', type: 'stdio', command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/bin/blog.mjs', '--port', '0'], env: { TOKEN: '${BLOG_TOKEN}' } };
    const owned = (server: PipelineMcpServer) => pipelineOf({ policies: [policy('publisher', { gate: gate('publish'), mcp: ['blog'] })], servers: [server] });
    expect(reservedServerFiles(owned(blog))).toEqual(['bin/blog.mjs']);
    const reviewed = safetySettings(owned(blog), { 'bin/blog.mjs': 'v1' });
    const changed = (server: PipelineMcpServer, hashes: Record<string, string>) => [...effectiveSafety(reviewed, safetySettings(owned(server), hashes)).changedServers];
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
