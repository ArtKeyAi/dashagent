import { ConfigAgent, type RequirementFix, type RequirementItem, type RequirementKind } from '@dashagent/types';
import { plural } from '@dashagent/ui';

/** How Connect reads. Wording only: every state and fix comes from `pipelines.requirements`. */

/** The checklist's groups, in the order the plan gives: servers first, files last. */
export const groups: Array<{ label: string; kinds: RequirementKind[] }> = [
  { label: 'MCP servers', kinds: ['mcp'] },
  { label: 'Keys', kinds: ['key'] },
  { label: 'Setup', kinds: ['setup'] },
  { label: 'Tools', kinds: ['tool'] },
  { label: 'Files', kinds: ['file', 'deps'] },
];

/** Required and not there: the only rows that stop a run. */
export const isMissing = (item: RequirementItem) => item.required && item.state === 'missing';

/** Something to act on: a required row that's missing, or an optional one that isn't there. */
export const isOpen = (item: RequirementItem) => item.state === 'missing' || item.state === 'warning';

export const canSkip = (item: RequirementItem) => item.fixes.some((fix) => fix.action === 'skip');

const metWords: Record<RequirementKind, string> = {
  mcp: 'Connected',
  key: 'In your keychain',
  setup: 'Filled in',
  tool: 'Installed',
  file: 'In the folder',
  deps: 'Installed',
};

/** The one line under a row's title that says where it stands. */
export function stateLine(item: RequirementItem): string {
  switch (item.state) {
    case 'met':
      return item.detail ?? metWords[item.kind];
    case 'skipped':
      return 'Running without it';
    case 'warning':
      return item.detail ? `Optional · ${item.detail}` : 'Optional, not connected';
    default:
      return item.detail ?? 'Not connected';
  }
}

/** "3 things to connect before it can run", or null when nothing required is missing. */
export function missingLine(items: RequirementItem[]): string | null {
  const missing = items.filter(isMissing).length;
  if (missing === 0) return null;
  return `${plural(missing, 'thing', 'things')} to connect before it can run`;
}

/** Names for a sentence: "DataForSEO and Exa", "DataForSEO, Exa and 2 more". */
export function names(items: RequirementItem[], shown = 3): string {
  return sentence(items.map((item) => item.title), shown);
}

/** Words for a sentence: "a", "a and b", "a, b and c", "a, b and 3 more". */
export function sentence(list: string[], shown = 3): string {
  if (list.length <= shown) return list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : (list[0] ?? '');
  return `${list.slice(0, shown - 1).join(', ')} and ${list.length - shown + 1} more`;
}

/** The source offer's button: the orchestrator names the project in the fix ("Import from studio"). */
export function sourceLabel(fixes: RequirementFix[]): string {
  const label = fixes.find((fix) => fix.action === 'importSource')?.label;
  return label && /^import from /i.test(label) ? label : 'Import from the source project';
}

export const agentNames: Record<ConfigAgent, string> = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode', antigravity: 'Antigravity' };

/** Where each agent keeps its MCP config, for the sentence that says what's read. */
const agentFiles: Record<ConfigAgent, string> = {
  claude: '~/.claude.json and its plugins',
  codex: '~/.codex/config.toml',
  opencode: 'opencode.json',
  antigravity: 'mcp_config.json',
};

/**
 * Which agents' config an `importAgent` fix reads: its target names one (`claude`), or none for all of them. Several
 * fixes on the screen read the one agent they share, or all of them.
 */
export function agentOf(fixes: RequirementFix[]): ConfigAgent | null {
  const agents = new Set(fixes.filter((fix) => fix.action === 'importAgent').map((fix) => ConfigAgent.safeParse(fix.target).data ?? null));
  return agents.size === 1 ? ([...agents][0] ?? null) : null;
}

/** "Look in Claude Code": the orchestrator's label when the fixes agree on one, else from the agent they read. */
export function agentLabel(fixes: RequirementFix[]): string {
  const labels = new Set(fixes.filter((fix) => fix.action === 'importAgent').map((fix) => fix.label));
  const label = labels.size === 1 ? [...labels][0]! : null;
  if (label && /^look in /i.test(label)) return label;
  const agent = agentOf(fixes);
  return agent ? `Look in ${agentNames[agent]}` : 'Look in your agents’ MCP config';
}

/** "Claude Code’s MCP config (~/.claude.json and its plugins)", or all four agents' when none is named. */
export function agentConfigWords(agent: ConfigAgent | null): string {
  if (agent) return `${agentNames[agent]}’s MCP config (${agentFiles[agent]})`;
  return `the MCP config of ${sentence(Object.values(agentNames), 4)}`;
}

/** A link a model or a config gave: shown only when it's https, with its host as the words. */
export function httpsLink(url: string | null): { href: string; host: string } | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' ? { href: parsed.href, host: parsed.host.replace(/^www\./, '') } : null;
  } catch {
    return null;
  }
}
