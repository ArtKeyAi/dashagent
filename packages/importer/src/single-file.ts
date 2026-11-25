import { existsSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, dirname, join, relative, sep } from 'node:path';
import { isRecord, staysInside, toPosix } from './files';
import { parseMarkdown, parseYaml } from './frontmatter';

/**
 * What to copy for a single-file source. A file never brings its whole folder along: only a skill whose folder is
 * provably the skill (its `name` is the folder's name), and only the in-folder files a recipe or workflow references.
 */
export interface FilePlan {
  /** The folder the copy is rooted at. */
  root: string;
  /** Files to copy, relative to `root`; `all` copies the whole folder (a skill). */
  files: string[] | 'all';
  /** The file the user picked, relative to `root`. */
  entry: string;
}

const MAX_READ = 5 * 1024 * 1024;

export async function planFile(path: string): Promise<FilePlan> {
  const folder = dirname(path);
  const name = basename(path);
  const single: FilePlan = { root: folder, files: [name], entry: name };
  if (statSync(path).size > MAX_READ) return single;
  const text = (await readFile(path, 'utf8')).replace(/^\ufeff/, '');

  if (name.toLowerCase() === 'skill.md') {
    const skillName = parseMarkdown(text).data.name;
    if (typeof skillName === 'string' && skillName === basename(folder)) {
      return { root: folder, files: 'all', entry: name };
    }
    return single;
  }
  if (!/\.(ya?ml|json)$/i.test(name)) return single;
  const value = parseYaml(text);
  if (!isRecord(value)) return single;

  if (Array.isArray(value.nodes)) return archonPlan(path, value);
  const recipe = isRecord(value.recipe) ? value.recipe : value;
  if (typeof recipe.title === 'string' && typeof recipe.description === 'string') return recipePlan(folder, name);
  return single;
}

/** A Goose recipe: the file, its sub-recipes (recursively) and the files its extensions name under `{{ recipe_dir }}`. */
async function recipePlan(root: string, entry: string): Promise<FilePlan> {
  const files = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.shift()!;
    if (files.has(file) || !existsSync(join(root, file))) continue;
    files.add(file);
    const value = parseYaml(await readFile(join(root, file), 'utf8'));
    const recipe = isRecord(value) && isRecord(value.recipe) ? value.recipe : value;
    if (!isRecord(recipe)) continue;
    const base = dirname(file);
    for (const sub of Array.isArray(recipe.sub_recipes) ? recipe.sub_recipes : []) {
      if (isRecord(sub) && typeof sub.path === 'string') {
        const next = toPosix(join(base, sub.path));
        if (staysInside(next)) queue.push(next);
      }
    }
    const text = JSON.stringify(recipe.extensions ?? []);
    for (const match of text.matchAll(/\{\{\s*recipe_dir\s*\}\}\/([^"\s]+)/g)) {
      const ref = toPosix(join(base, match[1]!));
      if (staysInside(ref) && existsSync(join(root, ref)) && statSync(join(root, ref)).isFile()) files.add(ref);
    }
  }
  return { root, files: [...files].sort(), entry };
}

/** An Archon workflow: the file, plus the `.archon/commands/*.md` its command nodes name when it sits in `.archon/workflows/`. */
async function archonPlan(path: string, workflow: Record<string, unknown>): Promise<FilePlan> {
  const parts = path.split(sep);
  const at = parts.lastIndexOf('.archon');
  if (at < 0 || parts[at + 1] !== 'workflows') return { root: dirname(path), files: [basename(path)], entry: basename(path) };
  const root = parts.slice(0, at).join(sep) || sep;
  const entry = toPosix(relative(root, path));
  const files = new Set([entry]);
  const nodes = Array.isArray(workflow.nodes) ? workflow.nodes : [];
  for (const node of nodes) {
    if (!isRecord(node) || typeof node.command !== 'string') continue;
    for (const candidate of [`.archon/commands/${node.command}.md`]) {
      if (staysInside(candidate) && existsSync(join(root, candidate))) files.add(candidate);
    }
  }
  return { root, files: [...files].sort(), entry };
}
