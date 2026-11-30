import type { CapabilityInfo, GateKind, McpServerSpec, McpToolOverride, ToolOverrideInput } from '@dashagent/types';

/**
 * The Capabilities section's view (M6d): `suites.capabilities` grouped into subagents, actions and each MCP server's
 * tools, with each gate in words and where a tool's class comes from. Pure: no React.
 */

export interface CapabilityRow {
  id: string;
  kind: CapabilityInfo['kind'];
  /** The subagent, the action's title, or the tool's name. */
  name: string;
  /** One line on what it does, when the suite says. */
  caption: string | null;
  /** "Never asks", "Asks once per run", "Asks every time: sends". */
  gate: string;
  /** When a gate asks, by what the row is: "Before its first turn in each run", "Before each call". Null when ungated. */
  when: string | null;
  /** Tools only: "From the server's hints", "No hints from the server" or "Your override". */
  source: string | null;
  /** "Keys: A, B": keys only it gets, after its gate. */
  keys: string | null;
  /** Tools only: the server and tool, and the select's value. */
  tool: { server: string; name: string; value: OverrideValue; override: McpToolOverride | undefined } | null;
}

export interface CapabilityGroup {
  id: string;
  title: string;
  /** A server's own title, when it has one. */
  caption: string | null;
  rows: CapabilityRow[];
  /** Why a group shows no rows (a server whose tools aren't listed yet). */
  empty: string | null;
}

/** The override select's values: the server's hints, only reads, or a gate kind. */
export type OverrideValue = 'hints' | 'read' | GateKind;

export const OVERRIDE_OPTIONS: Array<{ value: OverrideValue; label: string }> = [
  { value: 'hints', label: 'Follows the server' },
  { value: 'read', label: 'Only reads' },
  { value: 'approval', label: 'Needs your approval' },
  { value: 'money', label: 'Spends money' },
  { value: 'publish', label: 'Publishes' },
  { value: 'send', label: 'Sends a message' },
  { value: 'delete', label: 'Deletes' },
];

const verbs: Record<GateKind, string | null> = { approval: null, money: 'spends money', publish: 'publishes', send: 'sends', delete: 'deletes' };

/** A gate in words: "Never asks", "Asks once per run", "Asks every time: sends". */
export function gateWords(capability: Pick<CapabilityInfo, 'gate' | 'per'>): string {
  if (!capability.gate) return 'Never asks';
  const verb = verbs[capability.gate.kind];
  const how = capability.per === 'call' ? 'Asks every time' : 'Asks once per run';
  return verb ? `${how}: ${verb}` : how;
}

/**
 * When a gate asks, so "once per run" and "every time" read as what they are: a subagent's gate asks before its first
 * turn in a run and covers the rest of it, an action's (or a tool's on every call) before each call, and a tool's once
 * per run at its first call.
 */
export function gateWhen(capability: Pick<CapabilityInfo, 'gate' | 'per' | 'kind'>): string | null {
  if (!capability.gate) return null;
  if (capability.per === 'call') return 'Before each call';
  return capability.kind === 'agent' ? 'Before its first turn in each run' : 'At its first call in each run';
}

const sources: Record<CapabilityInfo['source'], string> = {
  hint: 'From the server’s hints',
  default: 'No hints from the server',
  manifest: 'Your override',
};

/** `mcp:<server>/<tool>` → its server and tool; null for anything else. */
export function toolOf(id: string): { server: string; name: string } | null {
  if (!id.startsWith('mcp:')) return null;
  const rest = id.slice(4);
  const cut = rest.indexOf('/');
  return cut <= 0 ? null : { server: rest.slice(0, cut), name: rest.slice(cut + 1) };
}

export function overrideValue(override: McpToolOverride | undefined): OverrideValue {
  if (override === undefined) return 'hints';
  return override === 'read' ? 'read' : override.gate.kind;
}

/** The `tool.set` override for a picked value; a gate keeps the label and price it had. */
export function overrideInput(value: OverrideValue, current: McpToolOverride | undefined): ToolOverrideInput {
  if (value === 'hints') return null;
  if (value === 'read') return 'read';
  const gate = current && current !== 'read' ? current.gate : null;
  return { gate: { kind: value, label: gate?.label ?? null, cost: gate?.cost ?? null } };
}

export interface CapabilityContext {
  agents: Array<{ name: string; description: string | null }>;
  actions: Array<{ name: string; description: string | null }>;
  servers: McpServerSpec[];
}

/**
 * Subagents, then actions, then one group per MCP server (the suite's own order, then any other server a capability
 * names). A server with no tools listed yet keeps its group, with a line saying why it's empty. `filter` keeps the rows
 * whose name, caption, gate or server holds it (case ignored), and drops the groups it empties.
 */
export function capabilityGroups(list: CapabilityInfo[], context: CapabilityContext, filter = ''): CapabilityGroup[] {
  const needle = filter.trim().toLowerCase();
  const rowOf = (capability: CapabilityInfo): CapabilityRow => {
    const name = capability.id.replace(/^(agent|action):/, '');
    const tool = toolOf(capability.id);
    const server = tool ? context.servers.find((each) => each.name === tool.server) : undefined;
    const override = tool && server && Object.hasOwn(server.tools, tool.name) ? server.tools[tool.name] : undefined;
    const caption =
      capability.kind === 'agent'
        ? (context.agents.find((agent) => agent.name === name)?.description ?? null)
        : capability.kind === 'action'
          ? (context.actions.find((action) => action.name === name)?.description ?? null)
          : null;
    return {
      id: capability.id,
      kind: capability.kind,
      name: tool ? tool.name : capability.kind === 'action' ? capability.title : name,
      caption: caption?.trim() || null,
      gate: gateWords(capability),
      when: gateWhen(capability),
      source: capability.kind === 'tool' ? sources[capability.source] : null,
      keys: capability.reservedKeys.length > 0 ? `Keys: ${capability.reservedKeys.join(', ')}` : null,
      tool: tool ? { ...tool, value: overrideValue(override), override } : null,
    };
  };
  const matches = (row: CapabilityRow, group: string) =>
    !needle || [row.name, row.caption, row.gate, row.when, row.keys, group].some((text) => text?.toLowerCase().includes(needle));

  const groups: CapabilityGroup[] = [];
  const add = (id: string, title: string, caption: string | null, items: CapabilityInfo[], empty: string | null) => {
    const rows = items.map(rowOf).filter((row) => matches(row, title));
    if (rows.length > 0 || (!needle && empty)) groups.push({ id, title, caption, rows, empty: rows.length > 0 ? null : empty });
  };
  add('agents', 'Subagents', null, list.filter((item) => item.kind === 'agent'), null);
  add('actions', 'Actions', null, list.filter((item) => item.kind === 'action'), null);
  const named = list.filter((item) => item.kind === 'tool').map((item) => toolOf(item.id)?.server).filter((name): name is string => Boolean(name));
  const servers = [...new Set([...context.servers.map((server) => server.name), ...named])];
  for (const server of servers) {
    const spec = context.servers.find((each) => each.name === server);
    add(`server:${server}`, server, spec?.title ?? null, list.filter((item) => toolOf(item.id)?.server === server), 'Its tools show here after a run uses it.');
  }
  return groups;
}

/** How many rows there are in all, for showing the filter (over 20). */
export const rowCount = (groups: CapabilityGroup[]) => groups.reduce((total, group) => total + group.rows.length, 0);
