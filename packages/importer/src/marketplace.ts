import type { MarketplaceChoice } from '@dashagent/types';
import { archonWorkflows } from './detect';
import { asString, isRecord, parseJson, readText, staysInside, toPosix } from './files';
import { parseYaml } from './frontmatter';

/**
 * Marketplaces (Claude `.claude-plugin/marketplace.json`, Codex `.agents/plugins/marketplace.json`): the plugins they
 * list as choices, and a choice resolved to a folder in the same copy or a public github.com repo to clone.
 * Sources that would run code to resolve (npm, command) or download an archive are refused with a reason.
 */

export interface Marketplace {
  name: string;
  description: string | null;
  owner: string | null;
  choices: MarketplaceChoice[];
  /** The entries by plugin name: each is the plugin's manifest when the plugin has none. */
  entries: Record<string, Record<string, unknown>>;
}

export type ResolvedChoice =
  /** A folder inside the copy, relative to its root. */
  | { type: 'local'; folder: string; entry: Record<string, unknown> }
  /** A public github.com repo the orchestrator clones; `subdir` is the plugin's folder in it. */
  | { type: 'clone'; url: string; repo: string; ref: string | null; subdir: string | null; entry: Record<string, unknown> }
  | { type: 'refused'; reason: string };

const FILES = ['.agents/plugins/marketplace.json', '.agents/plugins/api_marketplace.json', '.claude-plugin/marketplace.json'];

export async function readMarketplace(root: string): Promise<Marketplace> {
  const market: Marketplace = { name: 'marketplace', description: null, owner: null, choices: [], entries: {} };
  let first = true;
  for (const file of FILES) {
    const value = parseJson((await readText(root, file)) ?? '');
    if (!isRecord(value)) continue;
    if (first) {
      market.name = asString(value.name) ?? market.name;
      market.description = asString(value.description) ?? (isRecord(value.metadata) ? asString(value.metadata.description) : null);
      market.owner = isRecord(value.owner) ? asString(value.owner.name) : null;
      first = false;
    }
    const pluginRoot = isRecord(value.metadata) ? asString(value.metadata.pluginRoot) : null;
    for (const raw of Array.isArray(value.plugins) ? value.plugins : []) {
      if (!isRecord(raw) || !asString(raw.name)) continue;
      const name = String(raw.name);
      if (market.entries[name]) continue;
      const entry = pluginRoot && typeof raw.source === 'string' && !/^\.{1,2}(\/|$)/.test(raw.source) ? { ...raw, source: `${pluginRoot}/${raw.source}` } : raw;
      market.entries[name] = entry;
      const resolved = resolveEntry(entry);
      market.choices.push({
        name,
        description: asString(raw.description),
        where: resolved.type === 'local' ? `this source, ${resolved.folder || '.'}` : resolved.type === 'clone' ? cloneWhere(resolved) : describe(entry),
        supported: resolved.type !== 'refused',
        reason: resolved.type === 'refused' ? resolved.reason : null,
      });
    }
  }
  return market;
}

/** Resolves a chosen plugin. */
export function resolveChoice(market: Marketplace, name: string): ResolvedChoice {
  const entry = market.entries[name];
  if (!entry) return { type: 'refused', reason: `The marketplace has no plugin "${name}".` };
  return resolveEntry(entry);
}

function resolveEntry(entry: Record<string, unknown>): ResolvedChoice {
  const source = entry.source;
  if (typeof source === 'string') return local(source, entry);
  if (!isRecord(source)) return { type: 'refused', reason: 'The entry has no source.' };
  const kind = asString(source.source);
  const ref = asString(source.sha) ?? asString(source.ref);
  switch (kind) {
    case 'local':
      return local(asString(source.path) ?? '', entry);
    case 'github': {
      const repo = asString(source.repo);
      return repo ? clone(repo, ref, null, entry) : { type: 'refused', reason: 'A github source needs a repo.' };
    }
    case 'url':
    case 'git-subdir': {
      const url = asString(source.url) ?? asString(source.repo);
      if (!url) return { type: 'refused', reason: `A ${kind} source needs a url.` };
      return clone(url, ref, asString(source.path), entry);
    }
    case 'npm':
      return { type: 'refused', reason: 'npm source: resolving it runs a package manager' };
    case 'command':
      return { type: 'refused', reason: 'command source: it runs a command on this computer' };
    case 'archive':
      return { type: 'refused', reason: 'archive source: refused in M4' };
    default:
      return { type: 'refused', reason: `${kind ?? 'unknown'} source: not supported` };
  }
}

function local(path: string, entry: Record<string, unknown>): ResolvedChoice {
  const folder = toPosix(path.trim() || '.');
  const normal = folder === '.' ? '' : folder;
  if (/^[A-Za-z]:|^\/|^\\/.test(path.trim()) || !staysInside(normal || '.')) {
    return { type: 'refused', reason: 'The plugin path leaves the marketplace folder.' };
  }
  return { type: 'local', folder: normal, entry };
}

/** Only public github.com over https (or `owner/repo`), no credentials in the URL, a subfolder that stays inside. */
function clone(raw: string, ref: string | null, path: string | null, entry: Record<string, unknown>): ResolvedChoice {
  let repo: string | null = null;
  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(raw)) repo = raw.replace(/\.git$/, '');
  else {
    try {
      const url = new URL(raw);
      const parts = url.pathname.replace(/^\/|\/$/g, '').replace(/\.git$/, '').split('/');
      if (url.protocol === 'https:' && url.hostname === 'github.com' && !url.username && !url.password && !url.port && parts.length === 2 && parts.every((part) => /^[A-Za-z0-9_.-]+$/.test(part))) {
        repo = parts.join('/');
      }
    } catch {
      repo = null;
    }
  }
  if (!repo || repo.split('/').some((part) => part === '.' || part === '..')) {
    return { type: 'refused', reason: 'Only public github.com repos can be imported. Clone it yourself and import the folder.' };
  }
  const subdir = path ? toPosix(path) : null;
  if (subdir && (!staysInside(subdir) || /^[A-Za-z]:/.test(subdir))) return { type: 'refused', reason: 'The plugin path leaves the repo.' };
  // The orchestrator passes the ref to git: never one that could read as an option.
  if (ref && (!/^[A-Za-z0-9_][A-Za-z0-9._/-]{0,199}$/.test(ref) || ref.includes('..'))) {
    return { type: 'refused', reason: 'The ref is not a branch, tag or commit.' };
  }
  return { type: 'clone', url: `https://github.com/${repo}.git`, repo, ref, subdir: subdir || null, entry };
}

function cloneWhere(choice: Extract<ResolvedChoice, { type: 'clone' }>): string {
  return `github.com/${choice.repo}${choice.subdir ? `, ${choice.subdir}` : ''}${choice.ref ? ` @ ${choice.ref}` : ''}`;
}

function describe(entry: Record<string, unknown>): string {
  const source = entry.source;
  if (isRecord(source)) return asString(source.url) ?? asString(source.package) ?? asString(source.command) ?? asString(source.repo) ?? 'unknown';
  return String(source ?? 'unknown');
}

/** An Archon folder with several workflows: one choice each. */
export async function archonChoices(root: string): Promise<MarketplaceChoice[]> {
  const choices: MarketplaceChoice[] = [];
  for (const path of await archonWorkflows(root)) {
    const value = parseYaml((await readText(root, path)) ?? '');
    const record = isRecord(value) ? value : {};
    choices.push({ name: asString(record.name) ?? path, description: asString(record.description), where: path, supported: true, reason: null });
  }
  return choices;
}
