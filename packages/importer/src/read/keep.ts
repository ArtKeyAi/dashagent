import { posix } from 'node:path';
import type { KeptPath, LeftOut } from '../summary';
import { keep, type Bag } from './collect';
import { NATIVE_CONFIG } from './pipeline';

/**
 * The keep rule for folder sources (agent projects, plugin roots, marketplace entries, Goose and Archon folders):
 * every file in the read root is kept, except agent config (read, then regenerated) and paths the pipeline owns.
 * Explicit keeps from the readers come first: skills, commands and referenced files keep their own target.
 */

export const REGENERATED = 'agent config: regenerated';
export const NOT_IMPORTED = 'agent config: not imported';
export const REPLACED = "replaced by the pipeline's own file";

const PLUGIN_MANIFEST = /^(\.claude-plugin|\.codex-plugin)\//;
/** Config of agents Dashagent doesn't run, which readProject notes as not imported. */
const OTHER_AGENT_CONFIG = /^(\.cursor|\.gemini|\.windsurf|\.github\/plugin)\/|^CLAUDE\.local\.md$/;
/** Files the build writes, or the pipeline owns at run time: a source file there would be taken for the pipeline's own. */
const PIPELINE_OWNED = /^(pipeline\.yaml|AGENTS\.md|\.mcp\.json|hooks\/hooks\.json|rules\.md|preferences\.md)$|^dashboard\/|^agents\/[^/]+\.md$/i;

function covered(bag: Bag, path: string): boolean {
  return bag.keep.some((item) => item.from === '' || item.from === path || path.startsWith(`${item.from}/`));
}

/** Keeps the whole folder (adding to `bag.keep`) and returns what's left out, with the reason. */
export function keepWholeFolder(bag: Bag, rulesFile: string | null): LeftOut[] {
  const agentFiles = new Set(bag.agents.map((agent) => agent.file));
  const leftOut: LeftOut[] = [];
  for (const path of [...bag.files].sort()) {
    if (covered(bag, path)) continue;
    if (NATIVE_CONFIG.test(path) || PLUGIN_MANIFEST.test(path) || bag.handled.has(path) || agentFiles.has(path) || path === rulesFile) {
      leftOut.push({ path, reason: REGENERATED });
    } else if (OTHER_AGENT_CONFIG.test(path)) {
      leftOut.push({ path, reason: NOT_IMPORTED });
    } else if (PIPELINE_OWNED.test(path)) {
      leftOut.push({ path, reason: REPLACED });
    } else {
      keep(bag, path);
    }
  }
  return leftOut;
}

/** Where a source file lands in the pipeline under a keep list, or null when it isn't kept. */
export function keptTarget(keepList: readonly KeptPath[], path: string): string | null {
  for (const { from, to } of keepList) {
    if (from === path) return to;
    if (from === '') return posix.join(to, path);
    if (path.startsWith(`${from}/`)) return posix.join(to, path.slice(from.length + 1));
  }
  return null;
}

/** What a Dashagent pipeline source leaves out: its agent-native files (the reader keeps everything else). */
export function pipelineLeftOut(bag: Bag): LeftOut[] {
  return [...bag.files].sort().filter((path) => !covered(bag, path)).map((path) => ({ path, reason: REGENERATED }));
}
