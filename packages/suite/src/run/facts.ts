import type { BundleItem } from '@dashagent/types';
import { actionToolName } from '../actions';
import { itemPath } from '../bundles';
import type { Suite, SuiteAction } from '../load';

/**
 * M6d: what a run's prompts say about the suite itself, from its manifest: where files go (bundles and outputs), its
 * actions and collections, and how far the run's bundle item is. Every turn carries them, so they stay short.
 */

/** The app's tools a session has, so a prompt names only those. */
export interface SessionTools {
  records: boolean;
  actions: boolean;
}

const DESCRIPTION_SHOWN = 120;
const oneLine = (text: string) => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > DESCRIPTION_SHOWN ? `${line.slice(0, DESCRIPTION_SHOWN - 1)}…` : line;
};

/**
 * "Where files go": each bundle's folder (the run's own item filled in) with its parts in order and who writes them,
 * then the other outputs. With `agent`, only that subagent's parts. Null when there's nothing to say.
 */
export function filesSection(suite: Pick<Suite, 'bundles' | 'outputs'>, options: { item?: BundleItem | null; agent?: string } = {}): string | null {
  const { item, agent } = options;
  const lines: string[] = [];
  for (const spec of suite.bundles) {
    const parts = agent ? spec.parts.filter((part) => part.by === agent) : spec.parts;
    if (agent && parts.length === 0) continue;
    const folder = item?.bundle === spec.name ? itemPath(spec, item.key) : spec.path;
    const named = parts.map((part) => `${part.file}${!agent && part.by ? ` (${part.by})` : ''}${part.optional ? ' (optional)' : ''}`);
    lines.push(`- ${folder}/: ${named.join(', ') || 'its files'}`);
  }
  if (!agent && suite.outputs.length > 0) lines.push(`- Other outputs: ${suite.outputs.join(', ')}`);
  return lines.length > 0 ? `## ${agent ? 'Your files' : 'Where files go'}\n\n${lines.join('\n')}` : null;
}

/** The tools part of a prompt: records (and the files-vs-records rule), collections, and the actions, one line each. */
export function toolLines(suite: Pick<Suite, 'collections' | 'actions'>, tools: SessionTools): string[] {
  const lines: string[] = [];
  if (tools.records && suite.collections.length > 0) {
    const names = suite.collections.map((collection) => `${collection.name}${collection.key ? ` (key ${collection.key})` : ''}`).join(', ');
    lines.push(`Collections, read and changed with the \`records_…\` tools: ${names}.`);
    lines.push('Write files directly in the suite folder with your own file tools: the `records_…` tools change collection rows only, never files.');
  }
  if (tools.actions && suite.actions.length > 0) {
    lines.push(
      "The suite's actions are your `action_…` tools: use them rather than doing their job another way. A script that is an action runs only through its tool, never directly: run directly, it gets none of the suite's keys and skips its gate.",
    );
    lines.push(...suite.actions.map(actionLine));
  }
  return lines;
}

/** One action: its tool, the script it runs (so a "node helpers/x.mjs" in the instructions maps to it), and how it runs. */
function actionLine(action: SuiteAction): string {
  const how = action.quick ? 'quick' : 'tracked';
  const gate = action.gate ? `, the user approves it first: ${action.gate.kind}` : '';
  const runs = action.run ? `, runs ${action.run}` : '';
  return `- ${action.name}: \`${actionToolName(action.name)}\`${runs} (${how}${gate}): ${oneLine(action.description ?? action.title)}`;
}

/** "Done: …; first missing: …" for the run's bundle item (the resume hint). Null when the run has none. */
export function progressSection(item: BundleItem | null | undefined): string | null {
  if (!item) return null;
  const done = item.parts.filter((part) => part.present).map((part) => part.file);
  const next = item.next ? `first missing: ${item.next.file}` : 'nothing missing';
  return `## Progress\n\n${item.path}/: Done: ${done.length > 0 ? done.join(', ') : 'nothing yet'}; ${next}.`;
}
