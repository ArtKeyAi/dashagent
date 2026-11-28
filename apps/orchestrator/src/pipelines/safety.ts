import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  effectiveSafety,
  reservedServerFiles,
  safetyChanges,
  safetySettings,
  undeclaredGatedScripts,
  withheldFor,
  type EffectiveSafety,
  type Holder,
  type NeedLink,
  type Pipeline,
  type SafetySettings,
} from '@dashagent/pipeline';
import type { McpServer, SafetyState } from '@dashagent/types';
import { writeJsonAtomic } from '../runs/files';
import type { Withhold } from './launch';
import { linkedServer, readSetup } from './setup';

/**
 * Pinned safety settings (M5b D10), in app data: `<data>/pipelines/<pipelineId>/safety.json`. Only an accepted import
 * or update review (`pinSafety`) and the user's own click in the app (`pipelines.confirmSafety`) write it. Everything
 * else that changes the pipeline's files (a dashboard, an edit job, the chat agent, a run's agent, the user's editor)
 * leaves it alone, so the pinned settings stay in force until the user confirms: gates only tighten, reservations
 * stay, a rewritten gated script doesn't run, and a new domain gets no key headers.
 *
 * A pipeline from before M5b has no file: its settings now are pinned the first time they're read.
 */

interface PinnedFile {
  version: 1;
  pinnedAt: number;
  settings: SafetySettings;
}

export const safetyFile = (dataDir: string, pipelineId: string) => join(dataDir, 'pipelines', pipelineId, 'safety.json');

export function readPinned(dataDir: string, pipelineId: string): PinnedFile | null {
  const file = safetyFile(dataDir, pipelineId);
  if (!existsSync(file)) return null;
  try {
    const value = JSON.parse(readFileSync(file, 'utf8')) as PinnedFile;
    if (value?.version !== 1 || typeof value.settings !== 'object') throw new Error('unknown shape');
    return value;
  } catch (error) {
    // A damaged file must not loosen anything: treat every gate as changed by refusing to guess.
    throw new Error(`The pipeline's pinned safety settings can't be read (${(error as Error).message}). Confirm them again in the app.`);
  }
}

/** A file's sha256, or null when it's missing or isn't a plain file (a link is never read through). */
async function fileHash(folder: string, path: string): Promise<string | null> {
  const full = join(folder, ...path.split('/'));
  const found = await lstat(full).catch(() => null);
  if (!found?.isFile()) return null;
  const bytes = await readFile(full).catch(() => null);
  return bytes ? createHash('sha256').update(bytes).digest('hex') : null;
}

/** The shared MCP servers of the app whose data folder this is, for the slot names of linked needs (set by the pipeline service). */
const sharedServers = new Map<string, () => McpServer[]>();

export function registerSharedServers(dataDir: string, servers: () => McpServer[]): void {
  sharedServers.set(dataDir, servers);
}

/** What each MCP need is linked to in the pipeline's setup: the shared server's id and its env or header names. */
export function needLinks(dataDir: string, pipelineId: string, pipeline: Pipeline): Record<string, NeedLink> {
  const setup = readSetup(dataDir, pipelineId);
  const servers = sharedServers.get(dataDir)?.() ?? [];
  const links: Record<string, NeedLink> = {};
  for (const need of pipeline.declares.requirements.mcp ?? []) {
    const id = linkedServer(setup, need.name);
    const transport = servers.find((server) => server.id === id)?.transport;
    links[need.name] = { server: id, slots: transport ? Object.keys(transport.type === 'stdio' ? transport.env : transport.headers) : [] };
  }
  return links;
}

/**
 * The pipeline's settings now, with the gated scripts outside `scripts:` and the reserved servers' files hashed from
 * disk. `links` (from `needLinks`) adds reserved MCP needs' links: compare only settings read the same way.
 */
export async function currentSafety(pipeline: Pipeline, links: Record<string, NeedLink> = {}): Promise<SafetySettings> {
  const hashes: Record<string, string | null> = {};
  for (const path of new Set([...undeclaredGatedScripts(pipeline), ...reservedServerFiles(pipeline)])) hashes[path] = await fileHash(pipeline.folder, path);
  return safetySettings(pipeline, hashes, links);
}

/** Pins the settings as they are now: after an accepted import or update review, after the user's confirm, or the first time. */
export async function pinSafety(dataDir: string, pipelineId: string, pipeline: Pipeline, now = Date.now()): Promise<SafetySettings> {
  const settings = await currentSafety(pipeline, needLinks(dataDir, pipelineId, pipeline));
  writeJsonAtomic(safetyFile(dataDir, pipelineId), { version: 1, pinnedAt: now, settings } satisfies PinnedFile);
  return settings;
}

/**
 * What applies to a run, a session or a dashboard call right now. Pins on first sight (pipelines from before M5b).
 * A pinned gated script whose gate is gone from the files now is still pinned, so its file is hashed here too: a
 * rewrite after the gate was removed must not run unconfirmed either.
 */
export async function effectiveFor(dataDir: string, pipelineId: string, pipeline: Pipeline): Promise<EffectiveSafety> {
  const current = await currentSafety(pipeline, needLinks(dataDir, pipelineId, pipeline));
  let pinned = readPinned(dataDir, pipelineId)?.settings ?? null;
  if (!pinned) pinned = await pinSafety(dataDir, pipelineId, pipeline);
  const effective = effectiveSafety(pinned, current);
  for (const [path, hash] of Object.entries(pinned.scriptHashes)) {
    if (path in current.scriptHashes) continue;
    if ((await fileHash(pipeline.folder, path)) !== hash) effective.changedScripts.add(path);
  }
  // A pinned gated script now pointing at another file is a changed script too: its card would name the old one.
  for (const script of pipeline.scripts) {
    if (pinned.gates[`script:${script.name}`] && !(script.path in pinned.scriptHashes)) effective.changedScripts.add(script.path);
  }
  return effective;
}

/**
 * What a session's holder may not have now (D8): every reserved key and MCP server, pinned or current, except its own
 * once `cleared`. A reservation removed from the files stays withheld until the user confirms.
 */
export async function withholdFor(dataDir: string, pipelineId: string, pipeline: Pipeline, holder: Holder, cleared: boolean): Promise<Withhold> {
  const effective = await effectiveFor(dataDir, pipelineId, pipeline);
  return withheldFor(pipeline, { keys: effective.reservedKeys, servers: effective.reservedServers }, holder, cleared);
}

/** For `pipelines.safety`: the differences from the pinned settings, which wait for the user's click. */
export async function safetyState(dataDir: string, pipelineId: string, pipeline: Pipeline): Promise<SafetyState> {
  const current = await currentSafety(pipeline, needLinks(dataDir, pipelineId, pipeline));
  const pinned = readPinned(dataDir, pipelineId);
  if (!pinned) {
    const settings = await pinSafety(dataDir, pipelineId, pipeline);
    return { pipelineId, pinnedAt: Date.now(), changes: safetyChanges(settings, settings) };
  }
  return { pipelineId, pinnedAt: pinned.pinnedAt, changes: safetyChanges(pinned.settings, current) };
}
