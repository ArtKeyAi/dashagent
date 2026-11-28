import { existsSync, lstatSync, type Stats } from 'node:fs';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { COPY_LIMITS, skipReason } from '../copy';
import { toPosix } from '../files';
import { ignoredOnDisk } from '../gitignore';
import { slug } from '../names';
import { pathTokens } from '../paths';
import type { OutsideCandidate, SourceSummary } from '../summary';
import { keptTarget } from './keep';
import { CODE_EXT } from './scan';

/**
 * Files outside the imported folder that its texts use ("uses" means referenced and found). A token counts only with
 * a folder part or a leading `../`; it's resolved against the referencing file's folder, the source root, then each
 * folder above up to the repo root (at most 3 levels, never above the home folder). Config and rules files are never
 * offered; a script brings its relative imports and its folder's package.json and lockfile; a path inside a skill
 * brings the whole skill. Nothing is followed through a link, and nothing is ever run.
 */

const TEXT_EXT = /\.(md|markdown|mdx|txt|ya?ml|toml)$/i;
const JS_EXT = /\.(js|mjs|cjs|ts|mts|cts|jsx|tsx)$/i;
const RULES_FILES = new Set(['claude.md', 'agents.md', 'gemini.md', 'claude.local.md']);
const PACKAGE_FILES = ['package.json', 'package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb'];
const SKILL_PATH = /^(?:(.+?)\/)?(\.agents\/skills|\.claude\/skills|skills)\/([^/]+)(?:\/|$)/;
const IMPORTS =
  /(?:\bimport\s+(?:[^'"`;]*?\s+from\s+)?|\bexport\s+[^'"`;]*?\s+from\s+|\bimport\s*\(\s*|\brequire\s*\(\s*)['"`](\.{1,2}\/[^'"`\s]+)['"`]/g;
const SELF_LOCATED = /import\.meta\.(?:url|dirname|filename)|__dirname|__filename|__file__/;
const SCAN_LIMIT = 1024 * 1024;
const MAX_CANDIDATES = 200;

const norm = (path: string) => (process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path));
/** True when `child` is strictly inside `parent`. */
const inside = (child: string, parent: string) => {
  const base = norm(parent);
  return norm(child).startsWith(base.endsWith(sep) ? base : `${base}${sep}`);
};
/** Never a folder above the home folder (the home folder itself may be a workspace). */
const allowed = (dir: string, homeDir: string) => !inside(homeDir, dir);

/** The nearest folder with `.git` (a folder or a file), `dir` itself or at most 3 levels up; never above the home folder. */
export function findRepoRoot(dir: string, homeDir: string): string | null {
  let current = resolve(dir);
  for (let level = 0; level <= 3; level++) {
    if (!allowed(current, homeDir)) return null;
    if (existsSync(join(current, '.git'))) return current;
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
  return null;
}

/** The folders above the source that may hold outside files, nearest first. */
function ancestorsOf(sourceDir: string, repoRoot: string | null, homeDir: string): string[] {
  if (repoRoot && norm(repoRoot) === norm(sourceDir)) return [];
  const list: string[] = [];
  let current = sourceDir;
  for (let level = 1; level <= 3; level++) {
    const parent = dirname(current);
    if (parent === current || !allowed(parent, homeDir)) break;
    list.push(parent);
    if (repoRoot && norm(parent) === norm(repoRoot)) break;
    current = parent;
  }
  return list;
}

interface Reference {
  token: string;
  /** The source file that names it. */
  foundIn: string;
  /** The folder (source-relative) a relative token starts from. */
  base: string;
}

export async function findOutside(opts: {
  summary: SourceSummary;
  sourceDir: string;
  repoRoot: string | null;
  homeDir: string;
}): Promise<OutsideCandidate[]> {
  const { summary, homeDir } = opts;
  const sourceDir = resolve(opts.sourceDir);
  const repoRoot = opts.repoRoot ? resolve(opts.repoRoot) : null;
  const bounds = ancestorsOf(sourceDir, repoRoot, homeDir);
  if (bounds.length === 0 || summary.kind === 'pipeline') return [];
  // Without a repo root, only explicit `../` paths are followed: a bare `helpers/x.mjs` is never looked for above.
  const search = repoRoot ? bounds : [];
  const gitignoreRoot = repoRoot ?? bounds[bounds.length - 1]!;
  const ignoreCache = new Map<string, string | null>();

  const taken = new Set(summary.files.map((path) => keptTarget(summary.keep, path)).filter((path): path is string => path !== null));
  const clashes = (to: string) => [...taken].some((path) => path === to || path.startsWith(`${to}/`) || to.startsWith(`${path}/`));
  const found = new Map<string, OutsideCandidate>();

  const add = (candidate: OutsideCandidate): boolean => {
    const key = norm(candidate.abs);
    const known = found.get(key);
    if (known) {
      for (const where of candidate.referencedIn) if (!known.referencedIn.includes(where)) known.referencedIn.push(where);
      return false;
    }
    if (found.size >= MAX_CANDIDATES || clashes(candidate.to)) return false;
    found.set(key, candidate);
    taken.add(candidate.to);
    return true;
  };

  /** Checks a resolved path the way the copy will: safety filter, size, .gitignore, no link anywhere on the way. */
  const usable = async (abs: string, ancestor: string, info: Stats): Promise<boolean> => {
    const rel = toPosix(relative(ancestor, abs));
    if (skipReason(rel, info.isDirectory())) return false;
    if (info.isFile() && info.size > COPY_LIMITS.maxFileBytes) return false;
    const parts = rel.split('/');
    for (let index = 1; index < parts.length; index++) {
      if ((await lstat(join(ancestor, ...parts.slice(0, index)))).isSymbolicLink()) return false;
    }
    return !(await ignoredOnDisk(gitignoreRoot, abs, info.isDirectory(), ignoreCache));
  };

  /** A file found from a script: an import or a package file, placed under the script's ancestor. */
  const addFile = async (abs: string, ancestor: string, kind: OutsideCandidate['kind'], referencedIn: string[]): Promise<OutsideCandidate | null> => {
    if (inside(abs, sourceDir) || !inside(abs, ancestor)) return null;
    // Config is never offered, however it's reached (`import cfg from '../.mcp.json'` too); package files come only here.
    if (kind !== 'package' && neverOffered(toPosix(relative(ancestor, abs)))) return null;
    const info = await lstat(abs).catch(() => null);
    if (!info?.isFile() || !(await usable(abs, ancestor, info))) return null;
    const candidate: OutsideCandidate = {
      from: toPosix(relative(sourceDir, abs)),
      abs,
      to: toPosix(relative(ancestor, abs)),
      kind,
      bytes: info.size,
      referencedIn,
      note: null,
    };
    if (!add(candidate)) return null;
    if (JS_EXT.test(abs)) await followScript(candidate, ancestor);
    return candidate;
  };

  /** A script's relative imports (transitively), its folder's package files, and a note when it finds files from its own location. */
  const followScript = async (script: OutsideCandidate, ancestor: string): Promise<void> => {
    const text = await readFile(script.abs, 'utf8').catch(() => '');
    if (SELF_LOCATED.test(text) && /['"`]\.\.(?:[/'"`])/.test(text)) {
      script.note = `It finds files from its own location (${script.to}); check it still finds them in the pipeline folder.`;
    }
    for (const match of text.matchAll(IMPORTS)) {
      const target = resolveImport(dirname(script.abs), match[1]!);
      if (target) await addFile(target, ancestor, 'file', [script.to]);
    }
    for (const name of PACKAGE_FILES) {
      const path = join(dirname(script.abs), name);
      if (existsSync(path)) await addFile(path, ancestor, 'package', []);
    }
  };

  for (const reference of await referencesOf(summary, sourceDir)) {
    const hit = await resolveReference(reference, sourceDir, bounds, search);
    if (!hit) continue;
    const { abs, ancestor, info } = hit;
    const rel = toPosix(relative(ancestor, abs));
    const skill = SKILL_PATH.exec(rel);
    if (skill) {
      const folder = join(ancestor, ...[skill[1], skill[2], skill[3]].filter((part): part is string => Boolean(part)).join('/').split('/'));
      const folderInfo = await lstat(folder).catch(() => null);
      if (folderInfo?.isDirectory() && existsSync(join(folder, 'SKILL.md')) && !inside(sourceDir, folder) && (await usable(folder, ancestor, folderInfo))) {
        add({
          from: toPosix(relative(sourceDir, folder)),
          abs: folder,
          to: `skills/${slug(skill[3]!, 'skill')}`,
          kind: 'skill',
          bytes: await folderBytes(folder, gitignoreRoot, ignoreCache),
          referencedIn: [reference.foundIn],
          note: null,
        });
        continue;
      }
    }
    if (info.isFile()) await addFile(abs, ancestor, 'file', [reference.foundIn]);
  }
  return [...found.values()].sort((a, b) => a.to.localeCompare(b.to));
}

/** Config, rules and package files are never offered on their own (a package file comes with its script). */
function neverOffered(rel: string): boolean {
  const parts = rel.split('/');
  const name = (parts[parts.length - 1] ?? '').toLowerCase();
  if (name.startsWith('.env') || name === '.mcp.json' || RULES_FILES.has(name) || PACKAGE_FILES.includes(name)) return true;
  if (/^settings(\.[\w-]+)?\.json$/.test(name)) return true;
  return parts.some((part) => part === '.claude' || part === '.codex');
}

/** Every path token in the texts the pipeline keeps: rules, agents, kept text and code files, and commands' paths. */
async function referencesOf(summary: SourceSummary, sourceDir: string): Promise<Reference[]> {
  const references: Reference[] = [];
  const addText = (text: string, foundIn: string, base: string) => {
    for (const { token } of pathTokens(text)) if (!token.startsWith('~')) references.push({ token, foundIn, base });
  };
  if (summary.rules) addText(summary.rules.text, summary.rules.file, '');
  for (const agent of summary.agents) addText(agent.body, agent.file, folderOf(agent.file));
  for (const agent of summary.baseline.agents) if (agent.instructions) addText(agent.instructions, `agents/${agent.name}.md`, '');
  for (const path of summary.files) {
    if (keptTarget(summary.keep, path) === null || !(TEXT_EXT.test(path) || CODE_EXT.test(path))) continue;
    const full = join(sourceDir, ...path.split('/'));
    const info = await lstat(full).catch(() => null);
    if (!info?.isFile() || info.size > SCAN_LIMIT) continue;
    addText(await readFile(full, 'utf8'), path, folderOf(path));
  }
  // Hooks and MCP servers run from the project root.
  for (const { token, foundIn } of summary.outsideRefs) references.push({ token, foundIn, base: '' });
  return references;
}

const folderOf = (path: string) => (dirname(path) === '.' ? '' : toPosix(dirname(path)));

/** The first place a token exists: the file's folder, the source root, then the folders above. Inside the source, nothing. */
async function resolveReference(
  reference: Reference,
  sourceDir: string,
  bounds: string[],
  search: string[],
): Promise<{ abs: string; ancestor: string; info: Stats } | null> {
  const token = reference.token.replace(/\/$/, '').replace(/^(\.\/)+/, '');
  const tries = [resolve(sourceDir, ...reference.base.split('/').filter(Boolean), token), resolve(sourceDir, token)];
  if (!token.startsWith('../')) tries.push(...search.map((dir) => resolve(dir, token)));
  for (const abs of tries) {
    if (norm(abs) === norm(sourceDir) || inside(abs, sourceDir)) {
      if (existsSync(abs)) return null;
      continue;
    }
    const ancestor = bounds.find((dir) => inside(abs, dir));
    if (!ancestor) continue;
    const info = await lstat(abs).catch(() => null);
    if (info && !info.isSymbolicLink()) return { abs, ancestor, info };
  }
  return null;
}

/** `./lib/words.mjs` from a script's folder: the file itself, with a known extension, or its index file. */
function resolveImport(dir: string, specifier: string): string | null {
  const base = resolve(dir, specifier.split('?')[0]!);
  const isFile = (path: string) => lstatSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
  const exts = ['', '.js', '.mjs', '.cjs', '.ts', '.mts', '.cts', '.json'];
  for (const ext of exts) if (isFile(`${base}${ext}`)) return `${base}${ext}`;
  for (const ext of exts.slice(1)) if (isFile(join(base, `index${ext}`))) return join(base, `index${ext}`);
  return null;
}

/** The bytes a skill folder brings, minus what the copy would leave out. */
async function folderBytes(folder: string, gitignoreRoot: string, cache: Map<string, string | null>): Promise<number> {
  let total = 0;
  const walk = async (dir: string) => {
    for (const name of await readdir(dir)) {
      const path = join(dir, name);
      const info = await lstat(path);
      if (info.isSymbolicLink() || skipReason(toPosix(relative(folder, path)), info.isDirectory())) continue;
      if (await ignoredOnDisk(gitignoreRoot, path, info.isDirectory(), cache)) continue;
      if (info.isDirectory()) await walk(path);
      else if (info.isFile()) total += info.size;
    }
  };
  await walk(folder);
  return total;
}
