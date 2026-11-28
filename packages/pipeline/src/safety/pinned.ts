import { createHash } from 'node:crypto';
import type { GateSpec, PipelineMcpServer, SafetyChange } from '@dashagent/types';
import type { Pipeline } from '../load';
import { everyStep, gateFor, mergeGates, targetKey, type GateTarget } from './gates';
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
  /**
   * Each reserved MCP server as reviewed: a reserved server holds keys only its owner may use, so a rewritten command
   * or code must not run with them unconfirmed. Absent in pins made before this field existed (nothing is compared).
   */
  servers?: Record<string, PinnedServer>;
  /** Hosts `net.fetch` may send key headers to: the declared `domains:`. */
  keyDomains: string[];
}

/** A reserved MCP server as pinned. */
export interface PinnedServer {
  /**
   * Stable JSON of its name, type, command or URL, args, and env or header names (never their values). For a reserved
   * MCP need met by a linked shared server: its name, the server id and the server's env or header names.
   */
  entry: string;
  /** Files under the pipeline folder its command or args point to, with their sha256 (null when missing). */
  files: Record<string, string | null>;
}

type SafetyPipeline = Pick<Pipeline, 'allSteps' | 'workflows' | 'agentPolicies' | 'scripts' | 'declares' | 'agents'>;

const PLUGIN_ROOT_REF = '${CLAUDE_PLUGIN_ROOT}';

/**
 * The file in the pipeline folder a command or argument names, relative with `/`: through `${CLAUDE_PLUGIN_ROOT}`, or
 * as a relative path with a folder in it (`./server.mjs`, `bin/server.mjs`). Null for anything else (`node`, `-y`, a URL).
 */
function folderFile(value: string): string | null {
  let path: string;
  const at = value.indexOf(PLUGIN_ROOT_REF);
  if (at !== -1) path = value.slice(at + PLUGIN_ROOT_REF.length).replace(/^[\\/]+/, '');
  else if (/^\.[\\/]/.test(value)) path = value.slice(2);
  else if (/^[A-Za-z0-9_.-]+[\\/]/.test(value)) path = value;
  else return null;
  path = path.replaceAll('\\', '/');
  const parts = path.split('/');
  if (!path || path.includes(':') || parts.includes('..') || parts.includes('')) return null;
  return path;
}

/** The reserved MCP servers the pipeline declares. */
function reservedServers(pipeline: SafetyPipeline): PipelineMcpServer[] {
  const reserved = reservations(pipeline).servers;
  return pipeline.declares.mcpServers.filter((server) => reserved.has(server.name));
}

/** What an MCP need (`requirements.mcp`) is linked to in setup: a shared server's id and its slot names, never values. */
export interface NeedLink {
  server: string | null;
  slots: string[];
}

/** Reserved names that are MCP needs with no bundled server: a shared server linked in setup meets them. */
function reservedNeeds(pipeline: SafetyPipeline): string[] {
  const reserved = reservations(pipeline).servers;
  return (pipeline.declares.requirements?.mcp ?? [])
    .map((need) => need.name)
    .filter((name) => reserved.has(name) && !pipeline.declares.mcpServers.some((server) => server.name === name));
}

function serverFiles(server: PipelineMcpServer): string[] {
  if (server.type !== 'stdio') return [];
  return [...new Set([server.command, ...server.args].map(folderFile).filter((path): path is string => path !== null))];
}

/** Files the reserved MCP servers run from the pipeline folder: the caller hashes them, as for undeclared gated scripts. */
export function reservedServerFiles(pipeline: SafetyPipeline): string[] {
  return [...new Set(reservedServers(pipeline).flatMap(serverFiles))];
}

function serverEntry(server: PipelineMcpServer): string {
  return JSON.stringify(
    server.type === 'stdio'
      ? { name: server.name, type: server.type, command: server.command, args: server.args, env: Object.keys(server.env).sort() }
      : { name: server.name, type: server.type, url: server.url, headers: Object.keys(server.headers).sort() },
  );
}

/** Every subagent and script that could run, turned off steps included (M6): turning one off changes no setting. */
function targets(pipeline: SafetyPipeline): GateTarget[] {
  const list: GateTarget[] = pipeline.agents.map((agent) => ({ kind: 'agent', name: agent.name }));
  for (const script of pipeline.scripts) list.push({ kind: 'script', ref: script.name });
  for (const step of everyStep(pipeline)) if (step.script) list.push({ kind: 'script', ref: step.script.ref });
  return list;
}

/** Gated script paths that aren't declared under `scripts:`: the caller hashes them (declared scripts carry their hash). */
export function undeclaredGatedScripts(pipeline: SafetyPipeline): string[] {
  const paths = new Set<string>();
  for (const step of everyStep(pipeline)) {
    if (step.script && step.gate && !pipeline.scripts.some((script) => script.name === step.script!.ref || script.path === step.script!.ref)) {
      paths.add(step.script.ref);
    }
  }
  return [...paths];
}

/**
 * The pipeline's settings now. `hashes` covers `undeclaredGatedScripts` and `reservedServerFiles`; `links` says what each
 * MCP need is linked to, so relinking a reserved need holds its owner until the user confirms, like a changed server.
 */
export function safetySettings(pipeline: SafetyPipeline, hashes: Record<string, string | null> = {}, links: Record<string, NeedLink> = {}): SafetySettings {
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
  const servers: Record<string, PinnedServer> = {};
  for (const server of reservedServers(pipeline)) {
    servers[server.name] = { entry: serverEntry(server), files: sortKeys(Object.fromEntries(serverFiles(server).map((path) => [path, hashes[path] ?? null]))) };
  }
  for (const name of reservedNeeds(pipeline)) {
    const link = Object.hasOwn(links, name) ? links[name] : undefined;
    servers[name] = { entry: JSON.stringify({ name, link: link?.server ?? null, slots: [...(link?.slots ?? [])].sort() }), files: {} };
  }
  return {
    version: 1,
    gates: sortKeys(gates),
    agentHashes: sortKeys(agentHashes),
    servers: sortKeys(servers),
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
  /** Reserved MCP servers whose entry or files changed since they were pinned: their owner doesn't run until the user confirms. */
  changedServers: Set<string>;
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
      changedServers: new Set(),
    };
  }
  const changedAgents = new Set(changedGatedAgents(pinned, current));
  const changedServers = new Set(changedReservedServers(pinned, current));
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
    changedServers,
  };
}

/** Reserved servers pinned whose entry or files differ now, or that are gone. */
function changedReservedServers(pinned: SafetySettings, current: SafetySettings): string[] {
  if (!pinned.servers) return [];
  return Object.entries(pinned.servers)
    .filter(([name, server]) => JSON.stringify(server) !== JSON.stringify(current.servers?.[name] ?? null))
    .map(([name]) => name);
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
  for (const name of changedReservedServers(pinned, current)) {
    changes.push({ what: `The reserved MCP server ${name}`, before: 'as reviewed', after: current.servers?.[name] ? 'changed' : 'removed' });
  }
  for (const host of current.keyDomains.filter((item) => !pinned.keyDomains.includes(item))) {
    changes.push({ what: `Key headers to ${host}`, before: 'not allowed', after: 'allowed' });
  }
  return changes;
}
