import type { RequirementFix, RequirementItem, RequirementKind } from '@dashagent/types';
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

/** The row's own way to meet it (the first fix that isn't "Run without it"). */
export const primaryFix = (item: RequirementItem): RequirementFix | null => item.fixes.find((fix) => fix.action !== 'skip') ?? null;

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
  const list = items.map((item) => item.title);
  if (list.length <= shown) return list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : (list[0] ?? '');
  return `${list.slice(0, shown - 1).join(', ')} and ${list.length - shown + 1} more`;
}

/** The source offer's button: the orchestrator names the project in the fix ("Import from studio"). */
export function sourceLabel(fixes: RequirementFix[]): string {
  const label = fixes.find((fix) => fix.action === 'importSource')?.label;
  return label && /^import from /i.test(label) ? label : 'Import from the source project';
}
