import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { safetyChanges, type Suite } from '@dashagent/suite';
import { currentSafety, needLinks, readPinned } from '../suites/safety';

/**
 * Why a save developer mode pulled in must wait in the import review for the user's click, or null when it can apply
 * by itself. `merged` is the suite as the update would leave it (merged in a scratch copy); `installed` is the suite
 * now. It waits when the merged suite differs from the pinned safety settings in anything (gates, reserved keys and
 * servers, action declarations and their files' hashes, tool overrides, key domains: `safetyChanges`), declares a key
 * the suite doesn't have yet, or adds or changes an MCP server (what it runs, the files it runs, or a need's entry).
 * Developer mode is never a way around a gate.
 */
export async function holdReason(dataDir: string, suiteId: string, installed: Suite | null, merged: Suite): Promise<string | null> {
  let pinned: ReturnType<typeof readPinned>;
  try {
    pinned = readPinned(dataDir, suiteId);
  } catch {
    return "The suite's pinned safety settings can't be read";
  }
  if (!pinned) return 'The suite has no pinned safety settings yet';
  const current = await currentSafety(merged, needLinks(dataDir, suiteId, merged));
  const reasons = safetyChanges(pinned.settings, current).map((change) => (change.after ? `${change.what} (${change.after})` : change.what));
  const keys = new Set(installed?.declares.keys.map((key) => key.name) ?? []);
  for (const key of merged.declares.keys) if (!keys.has(key.name)) reasons.push(`The new key ${key.name}`);
  const before = installed ? servers(installed) : new Map<string, string>();
  for (const [name, fingerprint] of servers(merged)) {
    if (!before.has(name)) reasons.push(`The new MCP server ${name}`);
    else if (before.get(name) !== fingerprint) reasons.push(`The MCP server ${name} (changed)`);
  }
  return reasons.length > 0 ? reasons.join('; ') : null;
}

/**
 * Each MCP server and need the suite declares, by name, to a fingerprint of what it runs: its entry (command, args, env
 * and header names, never values; or URL) with the hash of each file in the suite folder its command or args name, or
 * the need's own entry (tool overrides included).
 */
function servers(suite: Suite): Map<string, string> {
  const prints = new Map<string, string>();
  for (const server of suite.declares.mcpServers) {
    const entry =
      server.type === 'stdio'
        ? { type: server.type, command: server.command, args: server.args, env: Object.keys(server.env).sort(), files: [server.command, ...server.args].map((value) => fileHash(suite.folder, value)) }
        : { type: server.type, url: server.url, headers: Object.keys(server.headers).sort() };
    prints.set(server.name, JSON.stringify(entry));
  }
  for (const need of suite.mcp) if (!prints.has(need.name)) prints.set(need.name, JSON.stringify(need));
  return prints;
}

/** The sha256 of a file in the folder that a command or argument names (`./x.mjs`, `bin/x`, `${CLAUDE_PLUGIN_ROOT}/x`), else null. */
function fileHash(folder: string, value: string): string | null {
  const path = value.replace(/^\$\{CLAUDE_PLUGIN_ROOT\}[\\/]*/, '').replace(/^\.[\\/]/, '');
  if (!path || path.includes(':') || path.split(/[\\/]/).includes('..') || !/[\\/.]/.test(path)) return null;
  const full = join(folder, ...path.split(/[\\/]/));
  try {
    if (!existsSync(full) || !lstatSync(full).isFile()) return null;
    return createHash('sha256').update(readFileSync(full)).digest('hex');
  } catch {
    return null;
  }
}
