import { createHash } from 'node:crypto';
import type { GateSpec, SafetyChange } from '@dashagent/types';
import type { Pipeline } from '../load';
import { gateFor, mergeGates, targetKey, type GateTarget } from './gates';
import { reservations } from './reserve';

/**
 * Pinned safety settings (M5b D10). The app keeps the settings an accepted import or update review saw. Until the
 * user confirms a change in the app, the pinned settings stay in force: a gate can only get stricter, a reservation
 * can't be dropped, a rewritten gated script doesn't run, and a newly declared domain gets no key headers. That holds
 * whoever changed the files: a dashboard, an edit job, the chat agent, a run's agent or the user's own editor.
 */

export interface SafetySettings {
  version: 1;
  /** Target key (`agent:<name>`, `script:<name or path>`) to its gate. Ungated targets are absent. */
  gates: Record<string, GateSpec>;
  /** Reserved key or MCP server name to its owner's target key. */
  reservedKeys: Record<string, string>;
  reservedServers: Record<string, string>;
  /** Gated script paths to their sha256 (null when missing). */
  scriptHashes: Record<string, string | null>;
  /**
   * Every agent file's sha256. Only the subagents gated when pinned are compared, so a gated subagent's rewritten
   * instructions don't run unconfirmed. Absent in pins made before this field existed.
   */
  agentHashes?: Record<string, string>;
  /** Hosts `net.fetch` may send key headers to: the declared `domains:`. */
  keyDomains: string[];
}

type SafetyPipeline = Pick<Pipeline, 'steps' | 'workflows' | 'agentPolicies' | 'scripts' | 'declares' | 'agents'>;

/** Every subagent and script that could run. */
function targets(pipeline: SafetyPipeline): GateTarget[] {
  const list: GateTarget[] = pipeline.agents.map((agent) => ({ kind: 'agent', name: agent.name }));
  for (const script of pipeline.scripts) list.push({ kind: 'script', ref: script.name });
  for (const workflow of pipeline.workflows) {
    for (const step of workflow.steps) if (step.script) list.push({ kind: 'script', ref: step.script.ref });
  }
  return list;
}

/** Gated script paths that aren't declared under `scripts:`: the caller hashes them (declared scripts carry their hash). */
export function undeclaredGatedScripts(pipeline: SafetyPipeline): string[] {
  const paths = new Set<string>();
  for (const workflow of pipeline.workflows) {
    for (const step of workflow.steps) {
      if (step.script && step.gate && !pipeline.scripts.some((script) => script.name === step.script!.ref || script.path === step.script!.ref)) {
        paths.add(step.script.ref);
      }
    }
  }
  return [...paths];
}

/** The pipeline's settings now. `hashes` covers `undeclaredGatedScripts`. */
export function safetySettings(pipeline: SafetyPipeline, hashes: Record<string, string | null> = {}): SafetySettings {
  const gates: Record<string, GateSpec> = {};
  for (const target of targets(pipeline)) {
    const gate = gateFor(pipeline, target);
    if (gate) gates[targetKey(pipeline, target)] = gate;
  }
  const scriptHashes: Record<string, string | null> = {};
  for (const script of pipeline.scripts) if (gates[`script:${script.name}`]) scriptHashes[script.path] = script.hash;
  for (const path of undeclaredGatedScripts(pipeline)) scriptHashes[path] = hashes[path] ?? null;
  const agentHashes: Record<string, string> = {};
  for (const agent of pipeline.agents) agentHashes[agent.name] = agent.hash;
  const reserved = reservations(pipeline);
  return {
    version: 1,
    gates: sortKeys(gates),
    agentHashes: sortKeys(agentHashes),
    reservedKeys: sortKeys(Object.fromEntries(reserved.keys)),
    reservedServers: sortKeys(Object.fromEntries(reserved.servers)),
    scriptHashes: sortKeys(scriptHashes),
    keyDomains: [...new Set(pipeline.declares.domains.map((domain) => domain.host.toLowerCase()))].sort(),
  };
}

function sortKeys<T>(record: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(record).sort(([a], [b]) => a.localeCompare(b)));
}

export function fingerprintOf(settings: SafetySettings): string {
  return createHash('sha256').update(JSON.stringify(settings)).digest('hex');
}

/** What applies now: the pinned settings, tightened by any stricter current ones. */
export interface EffectiveSafety {
  gate(targetKey: string): GateSpec | null;
  reservedKeys: Map<string, string>;
  reservedServers: Map<string, string>;
  keyDomains: Set<string>;
  /** Gated scripts whose file changed since it was pinned: they don't run until the user confirms. */
  changedScripts: Set<string>;
  /** Gated subagents whose agent file changed since it was pinned: they don't run until the user confirms. */
  changedAgents: Set<string>;
}

export function effectiveSafety(pinned: SafetySettings | null, current: SafetySettings): EffectiveSafety {
  if (!pinned) {
    return {
      gate: (key) => current.gates[key] ?? null,
      reservedKeys: new Map(Object.entries(current.reservedKeys)),
      reservedServers: new Map(Object.entries(current.reservedServers)),
      keyDomains: new Set(current.keyDomains),
      changedScripts: new Set(),
      changedAgents: new Set(),
    };
  }
  const changedAgents = new Set(changedGatedAgents(pinned, current));
  const changedScripts = new Set(
    Object.entries(current.scriptHashes)
      .filter(([path, hash]) => path in pinned.scriptHashes && pinned.scriptHashes[path] !== hash)
      .map(([path]) => path),
  );
  return {
    gate: (key) => mergeGates([pinned.gates[key], current.gates[key]]),
    reservedKeys: new Map([...Object.entries(current.reservedKeys), ...Object.entries(pinned.reservedKeys)]),
    reservedServers: new Map([...Object.entries(current.reservedServers), ...Object.entries(pinned.reservedServers)]),
    keyDomains: new Set(current.keyDomains.filter((host) => pinned.keyDomains.includes(host))),
    changedScripts,
    changedAgents,
  };
}

/** Subagents gated when pinned whose agent file changed or went away since. */
function changedGatedAgents(pinned: SafetySettings, current: SafetySettings): string[] {
  if (!pinned.agentHashes) return [];
  return Object.entries(pinned.agentHashes)
    .filter(([name, hash]) => pinned.gates[`agent:${name}`] && (current.agentHashes?.[name] ?? null) !== hash)
    .map(([name]) => name);
}

const gateText = (gate: GateSpec | undefined) =>
  gate ? `${gate.kind}${gate.label ? ` (${gate.label})` : ''}${gate.cost ? `, ${gate.cost.amount} ${gate.cost.currency}` : ''}` : null;
const targetText = (key: string) => key.replace(/^agent:/, 'the subagent ').replace(/^script:/, 'the script ');

/** The differences the user confirms, in plain words. Empty when nothing changed. */
export function safetyChanges(pinned: SafetySettings, current: SafetySettings): SafetyChange[] {
  const changes: SafetyChange[] = [];
  for (const key of new Set([...Object.keys(pinned.gates), ...Object.keys(current.gates)])) {
    const before = gateText(pinned.gates[key]);
    const after = gateText(current.gates[key]);
    if (before !== after) changes.push({ what: `Gate on ${targetText(key)}`, before, after });
  }
  const reservedText = (kind: string, before: Record<string, string>, after: Record<string, string>) => {
    for (const name of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (before[name] !== after[name]) {
        changes.push({
          what: `${kind} ${name}`,
          before: before[name] ? `reserved for ${targetText(before[name])}` : 'not reserved',
          after: after[name] ? `reserved for ${targetText(after[name])}` : 'not reserved',
        });
      }
    }
  };
  reservedText('Key', pinned.reservedKeys, current.reservedKeys);
  reservedText('MCP server', pinned.reservedServers, current.reservedServers);
  for (const path of new Set([...Object.keys(pinned.scriptHashes), ...Object.keys(current.scriptHashes)])) {
    const before = path in pinned.scriptHashes;
    const after = path in current.scriptHashes;
    if (before && after && pinned.scriptHashes[path] !== current.scriptHashes[path]) {
      changes.push({ what: `The gated script ${path}`, before: 'as reviewed', after: 'changed' });
    } else if (before && !after) {
      changes.push({ what: `The gated script ${path}`, before: 'as reviewed', after: 'no longer gated, moved or removed' });
    } else if (!before && after) {
      changes.push({ what: `The gated script ${path}`, before: 'not reviewed', after: 'gated, not reviewed yet' });
    }
  }
  for (const name of changedGatedAgents(pinned, current)) {
    changes.push({ what: `The gated subagent ${name}'s instructions`, before: 'as reviewed', after: current.agentHashes?.[name] ? 'changed' : 'removed' });
  }
  for (const host of current.keyDomains.filter((item) => !pinned.keyDomains.includes(item))) {
    changes.push({ what: `Key headers to ${host}`, before: 'not allowed', after: 'allowed' });
  }
  return changes;
}
