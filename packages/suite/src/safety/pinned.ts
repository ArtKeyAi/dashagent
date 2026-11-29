import { createHash } from 'node:crypto';
import type { GateSpec, SuiteMcpServer, SafetyChange } from '@dashagent/types';
import type { Suite } from '../load';
import { gateFor, mergeGates, targetKey, type GateTarget } from './gates';
import { reservations } from './reserve';

/**
 * Pinned safety settings (M5b D10). The app keeps the settings an accepted import or update review saw. Until the
 * user confirms a change in the app, the pinned settings stay in force: a gate can only get stricter, a reservation
 * can't be dropped, a rewritten gated action doesn't run, and a newly declared domain gets no key headers. That holds
 * whoever changed the files: a dashboard, an edit job, the chat agent, a run's agent or the user's own editor.
 */

export interface SafetySettings {
  version: 1;
  /** Target key (`agent:<name>`, `action:<name>`) to its gate. Ungated targets are absent. */
  gates: Record<string, GateSpec>;
  /** Reserved key or MCP server name to its owner's target key. */
  reservedKeys: Record<string, string>;
  reservedServers: Record<string, string>;
  /** M6d: gated script actions, by name, to their file's sha256 (null when missing). Task 3 pins every action. */
  actionHashes: Record<string, string | null>;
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
  /** Files under the suite folder its command or args point to, with their sha256 (null when missing). */
  files: Record<string, string | null>;
}

type SafetySuite = Pick<Suite, 'agentPolicies' | 'actions' | 'declares' | 'agents'>;

const PLUGIN_ROOT_REF = '${CLAUDE_PLUGIN_ROOT}';

/**
 * The file in the suite folder a command or argument names, relative with `/`: through `${CLAUDE_PLUGIN_ROOT}`, or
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

/** The reserved MCP servers the suite declares. */
function reservedServers(suite: SafetySuite): SuiteMcpServer[] {
  const reserved = reservations(suite).servers;
  return suite.declares.mcpServers.filter((server) => reserved.has(server.name));
}

/** What an MCP need (`requirements.mcp`) is linked to in setup: a shared server's id and its slot names, never values. */
export interface NeedLink {
  server: string | null;
  slots: string[];
}

/** Reserved names that are MCP needs with no bundled server: a shared server linked in setup meets them. */
function reservedNeeds(suite: SafetySuite): string[] {
  const reserved = reservations(suite).servers;
  return (suite.declares.requirements?.mcp ?? [])
    .map((need) => need.name)
    .filter((name) => reserved.has(name) && !suite.declares.mcpServers.some((server) => server.name === name));
}

function serverFiles(server: SuiteMcpServer): string[] {
  if (server.type !== 'stdio') return [];
  return [...new Set([server.command, ...server.args].map(folderFile).filter((path): path is string => path !== null))];
}

/** Files the reserved MCP servers run from the suite folder: the caller hashes them. */
export function reservedServerFiles(suite: SafetySuite): string[] {
  return [...new Set(reservedServers(suite).flatMap(serverFiles))];
}

function serverEntry(server: SuiteMcpServer): string {
  return JSON.stringify(
    server.type === 'stdio'
      ? { name: server.name, type: server.type, command: server.command, args: server.args, env: Object.keys(server.env).sort() }
      : { name: server.name, type: server.type, url: server.url, headers: Object.keys(server.headers).sort() },
  );
}

/** Every subagent and action that could run. */
function targets(suite: SafetySuite): GateTarget[] {
  return [...suite.agents.map((agent) => ({ kind: 'agent' as const, name: agent.name })), ...suite.actions.map((action) => ({ kind: 'action' as const, name: action.name }))];
}

/**
 * The suite's settings now. `hashes` covers `reservedServerFiles`; `links` says what each
 * MCP need is linked to, so relinking a reserved need holds its owner until the user confirms, like a changed server.
 */
export function safetySettings(suite: SafetySuite, hashes: Record<string, string | null> = {}, links: Record<string, NeedLink> = {}): SafetySettings {
  const gates: Record<string, GateSpec> = {};
  for (const target of targets(suite)) {
    const gate = gateFor(suite, target);
    if (gate) gates[targetKey(target)] = gate;
  }
  const actionHashes: Record<string, string | null> = {};
  for (const action of suite.actions) if (action.kind === 'script' && gates[`action:${action.name}`]) actionHashes[action.name] = action.hash;
  const agentHashes: Record<string, string> = {};
  for (const agent of suite.agents) agentHashes[agent.name] = agent.hash;
  const reserved = reservations(suite);
  const servers: Record<string, PinnedServer> = {};
  for (const server of reservedServers(suite)) {
    servers[server.name] = { entry: serverEntry(server), files: sortKeys(Object.fromEntries(serverFiles(server).map((path) => [path, hashes[path] ?? null]))) };
  }
  for (const name of reservedNeeds(suite)) {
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
    actionHashes: sortKeys(actionHashes),
    keyDomains: [...new Set(suite.declares.domains.map((domain) => domain.host.toLowerCase()))].sort(),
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
  /** Gated actions (by name) whose file changed since it was pinned: they don't run until the user confirms. */
  changedActions: Set<string>;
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
      changedActions: new Set(),
      changedAgents: new Set(),
      changedServers: new Set(),
    };
  }
  const changedAgents = new Set(changedGatedAgents(pinned, current));
  const changedServers = new Set(changedReservedServers(pinned, current));
  const changedActions = new Set(
    Object.entries(current.actionHashes)
      .filter(([name, hash]) => name in pinned.actionHashes && pinned.actionHashes[name] !== hash)
      .map(([name]) => name),
  );
  return {
    gate: (key) => mergeGates([pinned.gates[key], current.gates[key]]),
    reservedKeys: new Map([...Object.entries(current.reservedKeys), ...Object.entries(pinned.reservedKeys)]),
    reservedServers: new Map([...Object.entries(current.reservedServers), ...Object.entries(pinned.reservedServers)]),
    keyDomains: new Set(current.keyDomains.filter((host) => pinned.keyDomains.includes(host))),
    changedActions,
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
const targetText = (key: string) => key.replace(/^agent:/, 'the subagent ').replace(/^action:/, 'the action ');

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
  for (const name of new Set([...Object.keys(pinned.actionHashes), ...Object.keys(current.actionHashes)])) {
    const before = name in pinned.actionHashes;
    const after = name in current.actionHashes;
    if (before && after && pinned.actionHashes[name] !== current.actionHashes[name]) {
      changes.push({ what: `The gated action ${name}'s file`, before: 'as reviewed', after: 'changed' });
    } else if (before && !after) {
      changes.push({ what: `The gated action ${name}'s file`, before: 'as reviewed', after: 'no longer gated, moved or removed' });
    } else if (!before && after) {
      changes.push({ what: `The gated action ${name}'s file`, before: 'not reviewed', after: 'gated, not reviewed yet' });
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
