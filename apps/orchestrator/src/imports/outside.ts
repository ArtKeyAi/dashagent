import { lstat, readFile } from 'node:fs/promises';
import { join, posix, relative } from 'node:path';
import { copySource, fileHashes, findOutside, listFiles, treeHash, type OutsideCandidate, type SourceSummary } from '@dashagent/importer';
import type { OutsideRecord } from '../pipelines/source';
import { checkoutMore, repoPaths } from './github';

/**
 * Outside files (import gaps, "The import, end to end" step 3): files above the imported folder that its texts use,
 * found by the importer, copied through the safe copy's filter into `<import>/outside`, and hashed for the source
 * record (an update is "up to date" only while they're unchanged too).
 */

/** Where the source's files are on disk while it's imported: a folder, a marketplace's plugin folder, or a clone. */
export interface Origin {
  dir: string;
  repoRoot: string | null;
  /** A partial GitHub clone: only `dir` is checked out until more is asked for. */
  sparse: boolean;
}

export interface Outside {
  files: OutsideCandidate[];
  records: OutsideRecord[];
}

const toPosix = (path: string) => path.replaceAll('\\', '/');

export async function gatherOutside(options: {
  dataDir: string;
  summary: SourceSummary;
  origin: Origin;
  /** The folder the summary was read from (the safe copy), for a partial clone's mentions. */
  root: string;
  /** An empty folder for the copies. */
  dest: string;
  homeDir: string;
  signal?: AbortSignal;
}): Promise<Outside> {
  const { summary, origin } = options;
  if (summary.kind === 'pipeline') return { files: [], records: [] };
  if (origin.sparse && origin.repoRoot) {
    try {
      await checkoutMentioned(options.dataDir, origin.repoRoot, origin.dir, options.root, options.signal);
    } catch (error) {
      if (options.signal?.aborted) throw error;
      // The import still works without them: the review lists no outside files, and a step's missing file shows in Connect.
      return { files: [], records: [] };
    }
  }
  const files = await findOutside({ summary, sourceDir: origin.dir, repoRoot: origin.repoRoot, homeDir: options.homeDir });
  if (files.length === 0) return { files, records: [] };
  await copySource({ type: 'paths', items: files.map((file) => ({ path: file.abs, to: file.to })) }, options.dest, undefined, {
    gitignoreRoot: origin.repoRoot ?? origin.dir,
  });
  const hashes = await fileHashes(options.dest);
  const records = files.map((file) => {
    const own = Object.fromEntries(Object.entries(hashes).filter(([path]) => path === file.to || path.startsWith(`${file.to}/`)));
    return { from: file.from, to: file.to, kind: file.kind, hash: treeHash(own) };
  });
  return { files, records };
}

/** True when two imports found the same outside files with the same contents. */
export function sameOutside(a: readonly OutsideRecord[], b: readonly OutsideRecord[]): boolean {
  const key = (list: readonly OutsideRecord[]) =>
    list
      .map((item) => `${item.from}\0${item.to}\0${item.hash}`)
      .sort()
      .join('\n');
  return key(a) === key(b);
}

const TEXT = /\.(md|markdown|mdx|txt|ya?ml|toml|json|m?[jt]s|c[jt]s|jsx|tsx|py|sh|ps1|rb)$/i;
const SCRIPT = /\.(m?[jt]s|c[jt]s|jsx|tsx)$/i;
const SKILL = /^(?:(.+?)\/)?(\.agents\/skills|\.claude\/skills|skills)\/([^/]+)\//;
const CORPUS_LIMIT = 20 * 1024 * 1024;
const MAX_PATTERNS = 200;

/**
 * A partial clone has nothing above its path on disk, so the importer can't find outside files there. Before it looks,
 * this checks out every path above the source (at most 3 levels) that the source's texts mention: a mentioned file, a
 * mentioned script's whole folder (its imports and package files), a mentioned skill's folder, and each `.mcp.json`.
 * A superset the importer then narrows; nothing outside the repo's own commit is fetched.
 */
async function checkoutMentioned(dataDir: string, clone: string, dir: string, root: string, signal?: AbortSignal): Promise<void> {
  const sub = toPosix(relative(clone, dir));
  if (!sub) return;
  const corpus = await textOf(root);
  const above: string[] = [];
  for (let current = sub, level = 0; level < 3; level++) {
    const parent = posix.dirname(current);
    current = parent === '.' ? '' : parent;
    above.push(current);
    if (!current) break;
  }
  const patterns = new Set<string>();
  const under = (base: string, path: string) => (base ? `${base}/${path}` : path);
  for (const path of await repoPaths(dataDir, clone, signal)) {
    if (path === sub || path.startsWith(`${sub}/`)) continue;
    for (const base of above) {
      if (base && !path.startsWith(`${base}/`)) continue;
      const rel = base ? path.slice(base.length + 1) : path;
      if (rel === '.mcp.json') {
        patterns.add(`/${path}`);
        continue;
      }
      const skill = SKILL.exec(rel);
      if (skill) {
        const folder = skill[0].slice(0, -1);
        if (corpus.includes(folder)) patterns.add(`/${under(base, folder)}/`);
        continue;
      }
      if (!(rel.includes('/') ? corpus.includes(rel) : corpus.includes(`../${rel}`))) continue;
      const folder = posix.dirname(path);
      patterns.add(SCRIPT.test(rel) && folder !== '.' ? `/${folder}/` : `/${path}`);
    }
  }
  await checkoutMore(dataDir, clone, [...patterns].slice(0, MAX_PATTERNS), signal);
}

async function textOf(root: string): Promise<string> {
  const parts: string[] = [];
  let total = 0;
  for (const path of await listFiles(root)) {
    if (!TEXT.test(path)) continue;
    const full = join(root, ...path.split('/'));
    const info = await lstat(full);
    if (!info.isFile() || total + info.size > CORPUS_LIMIT) continue;
    total += info.size;
    parts.push(await readFile(full, 'utf8'));
  }
  return parts.join('\n');
}
