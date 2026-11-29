import { posix } from 'node:path';
import type { Draft } from './draft';
import type { SourceSummary } from './summary';

/**
 * Paths in text. A token is path-like when it has a folder part (`helpers/x.mjs`, `.claude/skills/x/`) or starts
 * with `../`. URLs, `${VAR}/…` and `$VAR/…` aren't tokens. The path map says where files moved in the suite
 * folder (old → new); the build applies it to kept text files, agent bodies and rules.
 */

/** A leading `@` (Claude's `@path` import, `@../shared/x.md`) isn't part of the path. */
const TOKEN = /(?<![A-Za-z0-9_.@~+/\\:$}-])@?((?:\.{1,2}\/)*[A-Za-z0-9_.~+-][A-Za-z0-9_.@~+-]*(?:\/[A-Za-z0-9_.@~+-]+)*\/?)/g;

export interface PathToken {
  token: string;
  index: number;
}

/** Path-like tokens in a text, trailing sentence dots trimmed. */
export function pathTokens(text: string): PathToken[] {
  const found: PathToken[] = [];
  for (const match of text.matchAll(TOKEN)) {
    const token = trimToken(match[1]!);
    if (token.includes('/') && /[A-Za-z0-9_]/.test(token)) found.push({ token, index: match.index ?? 0 });
  }
  return found;
}

function trimToken(token: string): string {
  return /^[./]+$/.test(token) ? token : token.replace(/\.+$/, '');
}

/** Old path → new path, longest first. Each entry is a file or a folder (no trailing slash). */
export type PathMap = Array<{ from: string; to: string }>;

/** Where a token points in the suite, or null when the map doesn't move it. `file` is the text's source path. */
export function mapToken(token: string, map: PathMap, file?: string): string | null {
  if (map.length === 0) return null;
  const slash = token.endsWith('/') && token.length > 1;
  const bare = slash ? token.slice(0, -1) : token;
  const forms = [bare.replace(/^(\.\/)+/, '')];
  if (bare.startsWith('../') && file) forms.push(posix.normalize(posix.join(posix.dirname(file), bare)));
  for (const form of forms) {
    for (const { from, to } of map) {
      // A folder that moved into itself (`skills` → `skills/name`): a path already under the new place stays.
      if (to.startsWith(`${from}/`) && (form === to || form.startsWith(`${to}/`))) continue;
      if (form === from) return `${to}${slash ? '/' : ''}`;
      if (form.startsWith(`${from}/`)) return `${to}${form.slice(from.length)}${slash ? '/' : ''}`;
    }
  }
  return null;
}

/** The text with every moved path rewritten. `root` goes before each new path (`${CLAUDE_PLUGIN_ROOT}/` in a command). */
export function rewritePaths(text: string, map: PathMap, file?: string, root = ''): string {
  if (map.length === 0) return text;
  return text.replace(TOKEN, (match, inner: string) => {
    const token = trimToken(inner);
    if (!token.includes('/')) return match;
    const mapped = mapToken(token, map, file);
    if (mapped === null) return match;
    const at = match.slice(0, match.length - inner.length);
    const lead = root || (token.startsWith('./') && !token.startsWith('../') ? './' : '');
    return `${at}${lead}${mapped}${inner.slice(token.length)}`;
  });
}

/** A hook or MCP command line, its moved files under the suite folder's variable (it may run from elsewhere). */
export function rewriteCommand(command: string, map: PathMap): string {
  return rewritePaths(command, map, undefined, '${CLAUDE_PLUGIN_ROOT}/');
}

/** Moved paths a text still uses, with where they went. */
export function oldPaths(text: string, map: PathMap): Array<{ old: string; now: string }> {
  const hits: Array<{ old: string; now: string }> = [];
  for (const { token } of pathTokens(text)) {
    const now = mapToken(token, map);
    if (now !== null && !hits.some((hit) => hit.old === token)) hits.push({ old: token, now });
  }
  return hits;
}

const OUTSIDE_PROSE = /\b(?:the\s+)?(?:folder|directory)\s+above\b|\brepo(?:sitory)?\s+root\b|\bparent\s+(?:folder|directory)\b/i;

/** Words or paths that point outside the suite folder (for a warning), or null. */
export function outsideWording(text: string): string | null {
  const phrase = OUTSIDE_PROSE.exec(text)?.[0];
  if (phrase) return phrase;
  return pathTokens(text).find(({ token }) => token.startsWith('../'))?.token ?? null;
}

/** Where the source was: its folder's name (`<blog>/x` means `x`) and, for a folder on this computer, its path. */
export interface SourceFolder {
  name: string;
  dir: string | null;
}

export interface OutsideRewrite {
  from: string;
  to: string;
}

const SUITE_FOLDER = 'the suite folder';

/**
 * M6d: instructions that point outside the suite, rewritten to the suite's own folder (agents run there): "the repo
 * root (the folder above `<blog>`)", "the parent folder", `<blog>/x` for the source's own folder, and absolute paths
 * into the source folder. `../` paths to copied outside files are `rewritePaths`'s; any other stays, with a warning.
 */
export function rewriteOutside(text: string, source: SourceFolder | null): { text: string; rewrites: OutsideRewrite[] } {
  const rewrites: OutsideRewrite[] = [];
  const swap = (pattern: RegExp, to: (match: string, ...groups: string[]) => string) => {
    text = text.replace(pattern, (match: string, ...groups: string[]) => {
      const now = to(match, ...groups);
      if (now !== match && !rewrites.some((item) => item.from === match)) rewrites.push({ from: match, to: now });
      return now;
    });
  };
  swap(/\b(?:the\s+)?repo(?:sitory)?\s+root(?:\s*\((?:the\s+)?(?:folder|directory)\s+above\s+[^)\n]*\))?/gi, () => SUITE_FOLDER);
  swap(/\b(?:the\s+)?(?:folder|directory)\s+above\s+(?:`[^`\n]*`|<[^>\s]*>|[^\s.,;:)]+)/gi, () => SUITE_FOLDER);
  swap(/\b(?:the\s+)?parent\s+(?:folder|directory)\b/gi, () => SUITE_FOLDER);
  if (source) {
    const name = escape(source.name);
    swap(new RegExp(`<${name}>/`, 'g'), () => '');
    swap(new RegExp(`\`<${name}>\``, 'g'), () => SUITE_FOLDER);
    if (source.dir) {
      const dir = source.dir.replace(/[\\/]+$/, '').split(/[\\/]/).map(escape).join('[\\\\/]');
      swap(new RegExp(`${dir}(?:[\\\\/]([^\\s\`'")\\]]*)|(?![\\w.-]))`, 'gi'), (_match, rest = '') => (rest ? rest.replaceAll('\\', '/') : SUITE_FOLDER));
    }
  }
  return { text, rewrites };
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const SKILL_TAIL = /(?:^|\/)((?:\.agents\/|\.claude\/)?skills\/[^/]+)$/;

/**
 * The path map of an import: folders and files the readers moved (skills, commands), source agent files the draft
 * writes as `agents/<name>.md`, and outside files (`../helpers/x.mjs` → `helpers/x.mjs`; an outside skill folder
 * also by its repo path, `.agents/skills/x` → `skills/x`). A Dashagent suite moves nothing.
 */
export function pathMap(summary: Pick<SourceSummary, 'kind' | 'keep' | 'agents' | 'outside'>, draft?: Pick<Draft, 'agents'>): PathMap {
  if (summary.kind === 'suite') return [];
  const map = new Map<string, string>();
  const add = (from: string, to: string) => {
    if (from && from !== to && !map.has(from)) map.set(from, to);
  };
  for (const { from, to } of summary.keep) add(from, to);
  for (const agent of summary.agents) {
    const written = draft?.agents.find((item) => item.from === agent.file) ?? draft?.agents.find((item) => item.name === agent.name && !item.from);
    if (written) add(agent.file, `agents/${written.name}.md`);
  }
  for (const file of summary.outside?.files ?? []) {
    add(file.from, file.to);
    const tail = file.kind === 'skill' ? SKILL_TAIL.exec(file.from)?.[1] : undefined;
    if (tail) add(tail, file.to);
  }
  return [...map].map(([from, to]) => ({ from, to })).sort((a, b) => b.from.length - a.from.length);
}

/** The draft's rules and written instructions with moved paths rewritten (for the baseline, which must pass the check). */
export function rewriteDraft(draft: Draft, map: PathMap): Draft {
  if (map.length === 0) return draft;
  return {
    ...draft,
    ...(draft.rules ? { rules: rewritePaths(draft.rules, map).slice(0, 20000) } : {}),
    agents: draft.agents.map((agent) => (agent.instructions ? { ...agent, instructions: rewritePaths(agent.instructions, map).slice(0, 20000) } : agent)),
  };
}
