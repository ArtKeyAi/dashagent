import { safetyChanges, type Suite } from '@dashagent/suite';
import { currentSafety, needLinks, readPinned } from '../suites/safety';

/**
 * Why a save developer mode pulled in must wait in the import review for the user's click, or null when it can apply
 * by itself. `merged` is the suite as the update would leave it (merged in a scratch copy); `installed` is the suite
 * now. It waits when the merged suite differs from the pinned safety settings in anything (gates, reserved keys and
 * servers, action declarations and their files' hashes, tool overrides, key domains: `safetyChanges`), declares a key
 * the suite doesn't have yet, or adds an MCP server. Developer mode is never a way around a gate.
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
  const servers = (suite: Suite) => [...suite.declares.mcpServers.map((server) => server.name), ...suite.mcp.map((need) => need.name)];
  const had = new Set(installed ? servers(installed) : []);
  for (const name of new Set(servers(merged))) if (!had.has(name)) reasons.push(`The new MCP server ${name}`);
  return reasons.length > 0 ? reasons.join('; ') : null;
}
