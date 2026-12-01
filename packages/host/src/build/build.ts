import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DASHBOARD_DIR } from '@dashagent/suite';
import type { BuildProblem } from '@dashagent/types';
import { CODE_FILE, DASHBOARD_ENTRY, classWarnings, type SourceFile } from './build-check';
import { esbuildCompiler, shippedClasses } from './compile';

/**
 * Building a suite's `dashboard/` into one script (M5 "Building and serving"): its sources read and hashed, checked,
 * then compiled. The orchestrator caches builds by that hash and rebuilds on a change (`createBuilds`).
 */

export interface BuildResult {
  ok: boolean;
  /** The compiled script, when it built. */
  script: string | null;
  problems: BuildProblem[];
  warnings: BuildProblem[];
}

/** Compiles checked sources into one script, with the runtime's modules (react, the SDK, the kit) left out. */
export interface Compiler {
  /** Part of the cache key, so a new compiler or runtime rebuilds every dashboard. */
  id: string;
  compile(input: { folder: string; entry: string; files: SourceFile[] }): Promise<BuildResult>;
}

/** Bumped when the checks change, so cached results are rebuilt. */
const CHECKS_VERSION = '2';
const MAX_FILES = 400;
const MAX_BYTES = 10_000_000;

interface Sources {
  files: SourceFile[];
  /** Every file's bytes, for the hash (assets included). */
  hash: string;
  problems: BuildProblem[];
}

/** Reads `dashboard/` (links skipped), or null when the suite has none. */
export function readSources(folder: string, compilerId: string): Sources | null {
  const root = join(folder, DASHBOARD_DIR);
  if (!lstatSync(root, { throwIfNoEntry: false })?.isDirectory()) return null;
  const hash = createHash('sha256').update(`${CHECKS_VERSION}\0${compilerId}\0`);
  const files: SourceFile[] = [];
  const problems: BuildProblem[] = [];
  let count = 0;
  let bytes = 0;
  const walk = (relative: string) => {
    const entries = readdirSync(join(folder, relative), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const entry of entries) {
      if (problems.length > 0) return;
      const path = `${relative}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      if (!entry.isFile()) continue;
      const data = readFileSync(join(folder, path));
      count += 1;
      bytes += data.length;
      if (count > MAX_FILES || bytes > MAX_BYTES) {
        if (problems.length === 0) problems.push({ file: DASHBOARD_DIR, line: null, message: `dashboard/ is too big: at most ${MAX_FILES} files and ${MAX_BYTES / 1_000_000} MB.` });
        return;
      }
      hash.update(`${path}\0${data.length}\0`).update(data);
      if (CODE_FILE.test(path) || path.endsWith('.css') || path.endsWith('.json')) files.push({ path, text: data.toString('utf8') });
    }
  };
  walk(DASHBOARD_DIR);
  return { files, hash: hash.digest('hex').slice(0, 16), problems };
}

export async function buildSources(folder: string, sources: Sources, compiler: Compiler, classes: ReadonlySet<string> | null): Promise<BuildResult> {
  const fail = (problems: BuildProblem[]): BuildResult => ({ ok: false, script: null, problems, warnings: [] });
  if (sources.problems.length > 0) return fail(sources.problems);
  if (!sources.files.some((file) => file.path === DASHBOARD_ENTRY)) {
    return fail([{ file: DASHBOARD_ENTRY, line: null, message: 'The entry file dashboard/App.tsx is missing. It default-exports the dashboard.' }]);
  }
  let result: BuildResult;
  try {
    result = await compiler.compile({ folder, entry: DASHBOARD_ENTRY, files: sources.files });
  } catch (error) {
    return fail([{ file: DASHBOARD_ENTRY, line: null, message: `The build stopped: ${(error as Error).message}` }]);
  }
  return { ...result, warnings: [...result.warnings, ...(classes ? classWarnings(sources.files, classes) : [])] };
}

/** Builds a suite's dashboard once, without the cache. Null sources (no `dashboard/`) fail. */
export async function buildDashboard(folder: string, compiler: Compiler = esbuildCompiler, classes: ReadonlySet<string> | null = shippedClasses()): Promise<BuildResult> {
  const sources = readSources(folder, compiler.id);
  if (!sources) return { ok: false, script: null, problems: [{ file: DASHBOARD_DIR, line: null, message: 'This suite has no dashboard/ folder.' }], warnings: [] };
  return buildSources(folder, sources, compiler, classes);
}
