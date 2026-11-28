import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import type { SourceRecord } from '../pipelines/source';

/**
 * Values from the project a pipeline was imported from (import gaps, decision 5): its `.env` lines and its project
 * `.mcp.json` entries, read from the original folder on the user's click (`env.importFromSource`), or by name only
 * (`sourceHas`). Nothing here writes, logs or returns a value to anything but its caller, which sends it straight to the
 * keychain. Folders are the source folder and the ones above it, up to its repo root, at most 3 levels and never above
 * the home folder (the same bounds as the importer's outside files).
 */

/** Where a pipeline's source sits on this computer, or null (GitHub, a zip, a single file, pasted config). */
export interface SourcePlace {
  sourceDir: string;
  repoRoot: string | null;
}

const MAX_LEVELS = 3;
const MAX_FILE = 1024 * 1024;

const norm = (path: string) => (process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path));
/** True when `child` is strictly inside `parent`. */
const inside = (child: string, parent: string) => {
  const base = norm(parent);
  return norm(child).startsWith(base.endsWith(sep) ? base : `${base}${sep}`);
};

/** True when `child` is `parent` or inside it. */
export const isInside = (child: string, parent: string) => norm(child) === norm(parent) || inside(child, parent);

export function sourcePlace(record: SourceRecord | undefined): SourcePlace | null {
  if (!record) return null;
  const sourceDir = record.sourceDir !== undefined ? record.sourceDir : record.location.type === 'folder' ? resolve(record.location.path) : null;
  return sourceDir ? { sourceDir, repoRoot: record.repoRoot ?? null } : null;
}

/** The folders above the source, nearest first, up to its repo root (at most 3 levels, never above the home folder). */
export function foldersAbove(sourceDir: string, repoRoot: string | null, homeDir: string): string[] {
  if (repoRoot && norm(repoRoot) === norm(sourceDir)) return [];
  const list: string[] = [];
  let current = resolve(sourceDir);
  for (let level = 1; level <= MAX_LEVELS; level++) {
    const parent = dirname(current);
    if (parent === current || inside(homeDir, parent)) break;
    list.push(parent);
    if (repoRoot && norm(parent) === norm(repoRoot)) break;
    current = parent;
  }
  return list;
}

/** A plain file's text (never through a link), or null. */
function readPlain(path: string): string | null {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info?.isFile() || info.size > MAX_FILE) return null;
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

const ENV_LINE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/;

/** The value of one `.env` line: quotes taken off, an unquoted trailing comment dropped; null when empty. */
function lineValue(raw: string): string | null {
  let value = raw.trim();
  const quote = value[0];
  if ((quote === '"' || quote === "'") && value.length >= 2 && value.endsWith(quote)) value = value.slice(1, -1);
  else value = value.replace(/\s+#.*$/, '').trim();
  return value === '' ? null : value;
}

function envEntries(place: SourcePlace, homeDir: string): Array<{ name: string; raw: string }> {
  const entries: Array<{ name: string; raw: string }> = [];
  for (const folder of [place.sourceDir, ...foldersAbove(place.sourceDir, place.repoRoot, homeDir)]) {
    const text = readPlain(join(folder, '.env'));
    if (text === null) continue;
    for (const line of text.split(/\r?\n/)) {
      const match = ENV_LINE.exec(line);
      if (match) entries.push({ name: match[1]!, raw: match[2]! });
    }
  }
  return entries;
}

/** Names with a value in the `.env` files, nearest folder first. Names only. */
export function envNames(place: SourcePlace, homeDir: string): Set<string> {
  return new Set(envEntries(place, homeDir).filter((entry) => lineValue(entry.raw) !== null).map((entry) => entry.name));
}

/** One `.env` value, from the nearest folder that sets it; null when none does. */
export function envValue(place: SourcePlace, homeDir: string, name: string): string | null {
  for (const entry of envEntries(place, homeDir)) {
    if (entry.name !== name) continue;
    const value = lineValue(entry.raw);
    if (value !== null) return value;
  }
  return null;
}

/** The nearest project `.mcp.json` above the source folder (never the folder's own, which the pipeline bundles). */
export function projectMcpPath(place: SourcePlace, homeDir: string): string | null {
  for (const folder of foldersAbove(place.sourceDir, place.repoRoot, homeDir)) {
    const path = join(folder, '.mcp.json');
    if (existsSync(path) && lstatSync(path).isFile()) return path;
  }
  return null;
}

/** The project `.mcp.json`'s text, or null. */
export function readProjectMcp(path: string | null): string | null {
  return path ? readPlain(path) : null;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The servers map of a `.mcp.json` (`mcpServers`, `mcp_servers`, or the file itself), as `projectMcpEntries` reads it. */
function serversOf(text: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return {};
  }
  if (!isRecord(value)) return {};
  return isRecord(value.mcpServers) ? value.mcpServers : isRecord(value.mcp_servers) ? value.mcp_servers : value;
}

/** Entry names in a `.mcp.json`. */
export function mcpEntryNames(text: string): string[] {
  const servers = serversOf(text);
  return Object.keys(servers).filter((name) => isRecord(servers[name]));
}

/** One entry's env values (a stdio server) or header values (a remote one), by variable or header name. */
export function mcpEntryValues(text: string, name: string): Record<string, string> {
  const servers = serversOf(text);
  const entry = Object.hasOwn(servers, name) ? servers[name] : undefined;
  if (!isRecord(entry)) return {};
  const values = isRecord(entry.env) && typeof entry.command === 'string' ? entry.env : isRecord(entry.headers) ? entry.headers : {};
  return Object.fromEntries(Object.entries(values).filter((pair): pair is [string, string] => typeof pair[1] === 'string' && pair[1] !== ''));
}

/** A value that only names an environment variable (`${NAME}`): the variable's name, else null. */
export function referencedName(value: string): string | null {
  return /^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/.exec(value.trim())?.[1] ?? null;
}
