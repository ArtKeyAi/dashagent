import type { Pipeline } from '../load';
import { gateFor, isAlwaysAsk, targetKey, type GateTarget } from './gates';

/**
 * Reserved keys and MCP servers (M5b D8, D9). A gated script or subagent can reserve them: they then reach only its
 * own process, after its gate is approved, and never the orchestrator, other subagents, the chat, other scripts or a
 * dashboard's `net.fetch`. That's what makes a gate hold however a run is composed: an agent in Auto can run any
 * command, but it can't publish or send without the key or the server.
 */

/** Key or server name to its owner's target key (`agent:<name>`, `script:<name>`). */
export interface Reservations {
  keys: Map<string, string>;
  servers: Map<string, string>;
}

type ReservePipeline = Pick<Pipeline, 'allSteps' | 'workflows' | 'agentPolicies' | 'scripts' | 'declares'>;

export function reservations(pipeline: ReservePipeline): Reservations {
  const keys = new Map<string, string>();
  const servers = new Map<string, string>();
  for (const policy of pipeline.agentPolicies) {
    const owner = `agent:${policy.agent}`;
    for (const key of policy.keys) if (!keys.has(key)) keys.set(key, owner);
    for (const server of policy.mcp) if (!servers.has(server)) servers.set(server, owner);
  }
  for (const script of pipeline.scripts) {
    for (const key of script.keys) if (!keys.has(key)) keys.set(key, `script:${script.name}`);
  }
  return { keys, servers };
}

export interface ReserveProblem {
  /** Where in `pipeline.yaml`, for the line number. */
  path: Array<string | number> | null;
  message: string;
}

const REFERENCE = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

/** Reservations that can't hold: two owners, an owner without an always-ask gate, or an unreserved server using a reserved key. */
export function checkReservations(pipeline: ReservePipeline): ReserveProblem[] {
  const problems: ReserveProblem[] = [];
  const keyOwners = new Map<string, string>();
  const serverOwners = new Map<string, string>();
  const owners: Array<{ target: GateTarget; at: Array<string | number>; keys: string[]; servers: string[] }> = [
    ...pipeline.agentPolicies.map((policy) => ({
      target: { kind: 'agent' as const, name: policy.agent },
      at: ['agents', policy.agent],
      keys: policy.keys,
      servers: policy.mcp,
    })),
    ...pipeline.scripts.map((script) => ({ target: { kind: 'script' as const, ref: script.name }, at: ['scripts', script.name], keys: script.keys, servers: [] })),
  ];
  for (const { target, at, keys, servers } of owners) {
    if (keys.length === 0 && servers.length === 0) continue;
    const owner = targetKey(pipeline, target);
    const gate = gateFor(pipeline, target);
    if (!gate || !isAlwaysAsk(gate.kind)) {
      problems.push({ path: at, message: `Only a script or subagent with a money, publish, send or delete gate can reserve keys or MCP servers; give ${owner.replace(':', ' ')} a gate.` });
    }
    for (const key of keys) {
      const other = keyOwners.get(key);
      if (other && other !== owner) problems.push({ path: [...at, 'keys'], message: `${key} is already reserved by ${other.replace(':', ' ')}.` });
      keyOwners.set(key, owner);
    }
    for (const server of servers) {
      const other = serverOwners.get(server);
      if (other && other !== owner) problems.push({ path: [...at, 'mcp'], message: `The MCP server "${server}" is already reserved by ${other.replace(':', ' ')}.` });
      serverOwners.set(server, owner);
    }
  }
  // A reserved key is a secret: its value would otherwise show unmasked in its owner's output.
  for (const key of pipeline.declares.keys) {
    const owner = keyOwners.get(key.name);
    if (owner && key.secret === false) {
      problems.push({ path: ['keys', key.name, 'secret'], message: `${key.name} is reserved by ${owner.replace(':', ' ')}, so it stays secret; remove \`secret: false\`.` });
    }
  }
  for (const server of pipeline.declares.mcpServers) {
    if (serverOwners.has(server.name)) continue;
    const values = server.type === 'stdio' ? [...Object.values(server.env), server.command, ...server.args] : [...Object.values(server.headers), server.url];
    for (const value of values) {
      for (const match of value.matchAll(REFERENCE)) {
        const name = match[1]!;
        if (keyOwners.has(name)) {
          problems.push({ path: null, message: `The MCP server "${server.name}" uses ${name}, which ${keyOwners.get(name)!.replace(':', ' ')} reserves. Reserve the server for it too, or don't reserve the key.` });
        }
      }
    }
  }
  return problems;
}

/** Who a session or process belongs to, for what it may get. */
export type Holder = { kind: 'agent'; name: string } | { kind: 'script'; ref: string } | { kind: 'orchestrator' | 'chat' | 'task' | 'dashboard' };

/**
 * The reserved keys and servers a holder must not get: every reservation, except its own once its gate is approved
 * in this run (or this call, for a script).
 */
export function withheldFor(
  pipeline: Pick<Pipeline, 'scripts'>,
  reserved: Reservations,
  holder: Holder,
  approved: boolean,
): { keys: string[]; servers: string[] } {
  const own = holder.kind === 'agent' || holder.kind === 'script' ? targetKey(pipeline, holder.kind === 'agent' ? holder : { kind: 'script', ref: holder.ref }) : null;
  const keep = (owner: string) => approved && owner === own;
  return {
    keys: [...reserved.keys].filter(([, owner]) => !keep(owner)).map(([key]) => key),
    servers: [...reserved.servers].filter(([, owner]) => !keep(owner)).map(([server]) => server),
  };
}
