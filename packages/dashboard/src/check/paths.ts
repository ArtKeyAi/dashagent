/**
 * Which paths a dashboard may name (M5): relative to its suite folder, with forward slashes, nothing that can step
 * out of it or reach the app's own files. Pure and lexical; the orchestrator also resolves each path with `realpath`,
 * so a junction or a symlink can't lead out.
 */

/** Files the app generates for each agent (M4). Dashboards may read them but never write them. */
export const GENERATED_PATHS = ['CLAUDE.md', 'opencode.jsonc', '.claude/', '.codex/', '.opencode/', '.agents/'] as const;

/**
 * The app's own folder (M6c: the suite's and its steps' context). Only you change it, in the app or the chat behind a
 * confirm card, so dashboards may read it but never write it, and edit jobs (Create, Describe a change, suggestions)
 * neither copy nor change it: they get the context in their prompt. `.dashagent/` is its name from before the rename.
 */
export const APP_OWNED_PATHS = ['.halfdesk/', '.dashagent/'] as const;

/** File names Windows reserves, with or without an extension. */
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
/** Characters Windows refuses in names, and control characters. `:` would also reach a drive or a file's streams. */
const BAD_CHARS = /[<>:"|?*\u0000-\u001f]/;

export type PathUse = 'read' | 'write';

/** Why a dashboard may not use this path, or null when it may. Comparisons ignore case, as Windows does. */
export function pathProblem(path: string, use: PathUse): string | null {
  const shown = JSON.stringify(path.length > 80 ? `${path.slice(0, 80)}…` : path);
  if (path.includes('\\')) return `${shown}: use forward slashes.`;
  if (path.startsWith('/') || /^[a-z]:/i.test(path)) return `${shown}: paths are relative to the suite folder.`;
  if (BAD_CHARS.test(path)) return `${shown}: a path can't contain control characters or any of < > : " | ? *.`;
  const parts = path.split('/');
  for (const part of parts) {
    if (part === '') return `${shown}: a path can't have an empty part (no leading, trailing or double slash).`;
    if (part === '.' || part === '..') return `${shown}: a path can't contain . or .. parts.`;
    if (/[. ]$/.test(part)) return `${shown}: a part of a path can't end with a dot or a space.`;
    if (RESERVED.test(part)) return `${shown}: Windows reserves the name "${part}".`;
    if (part.toLowerCase() === '.git') return `${shown}: .git folders are off limits.`;
  }
  if (use === 'write' && isUnder(path, GENERATED_PATHS)) return `${shown}: the app generates this file for the agents; dashboards can't change it.`;
  if (use === 'write' && isUnder(path, APP_OWNED_PATHS)) return `${shown}: this is the app's own folder (the context); only you change it, in the app or the chat.`;
  return null;
}

function isUnder(path: string, list: readonly string[]): boolean {
  const lower = path.toLowerCase();
  return list.some((generated) => {
    const name = generated.toLowerCase();
    return name.endsWith('/') ? lower === name.slice(0, -1) || lower.startsWith(name) : lower === name;
  });
}

/** Why a `files.list` glob is refused, or null. Globs are relative too; `*`, `**` and `?` are the wildcards. */
export function globProblem(glob: string): string | null {
  return pathProblem(glob.replace(/\*\*?|\?/g, 'x'), 'read');
}

/**
 * A glob as a regular expression over forward-slash paths, ignoring case: `*` and `?` stay inside one folder, `**`
 * spans folders (`data/**` is everything under `data/`, `**\/*.json` every JSON file).
 */
export function globRegExp(glob: string): RegExp {
  let source = '';
  for (let i = 0; i < glob.length; i++) {
    const char = glob[i]!;
    if (char === '*' && glob[i + 1] === '*') {
      i++;
      if (glob[i + 1] === '/') {
        i++;
        source += '(?:[^/]*/)*';
      } else {
        source += '.*';
      }
    } else if (char === '*') {
      source += '[^/]*';
    } else if (char === '?') {
      source += '[^/]';
    } else {
      source += char.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${source}$`, 'i');
}
