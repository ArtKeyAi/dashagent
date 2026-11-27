import { cpSync, existsSync, lstatSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DASHBOARD_DIR } from '@dashagent/pipeline';
import type { BuildProblem } from '@dashagent/types';
import { buildDashboard, readSources } from '../dashboards/build';
import { CODE_FILE } from '../dashboards/build-check';
import { esbuildCompiler } from '../dashboards/compile';
import { problemKey } from '../dashboards/edits';
import { fileBytes } from '../dashboards/edits/staging';
import { findTypeChecker, shown, typeCheckDashboard } from '../dashboards/edits/typecheck';
import { mergeFileText } from '../pipelines/checkpoints';
import type { DraftFile } from './store';

/**
 * A suggestion's draft against the dashboard as it is now (M6b): its files laid over a copy of `dashboard/`, built and
 * type-checked; and its rebase when the dashboard changed under it, one three-way merge per file.
 */

/** The hash of a pipeline's dashboard sources, or null when it has none. */
export function dashboardHash(folder: string): string | null {
  return readSources(folder, esbuildCompiler.id)?.hash ?? null;
}

/** Every code file under `dashboard/`, joined: what the detectors search for names. */
export function dashboardSource(folder: string): string | null {
  const sources = readSources(folder, esbuildCompiler.id);
  return sources ? sources.files.filter((file) => CODE_FILE.test(file.path)).map((file) => file.text).join('\n') : null;
}

const same = (a: Buffer | null, b: Buffer | null) => (a === null ? b === null : b !== null && a.equals(b));

/** Copies `dashboard/` (links left out) into `<to>/dashboard`, then writes the draft's files over it. */
function lay(folder: string, to: string, files: readonly DraftFile[]): void {
  const from = join(folder, DASHBOARD_DIR);
  if (existsSync(from)) cpSync(from, join(to, DASHBOARD_DIR), { recursive: true, filter: (source) => !lstatSync(source).isSymbolicLink() });
  mkdirSync(join(to, DASHBOARD_DIR), { recursive: true });
  for (const file of files) {
    const target = join(to, ...file.path.split('/'));
    if (file.after === null) {
      rmSync(target, { force: true });
      continue;
    }
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, file.after);
  }
}

export interface DraftCheck {
  /** Build problems, then type problems the dashboard doesn't already have. */
  problems: BuildProblem[];
  /** The built draft, when it built. */
  script: string | null;
  /** The draft's sources hash: its build id. */
  hash: string | null;
}

/**
 * Builds and type-checks the draft over the dashboard in `folder`, in `scratch` (made fresh, removed after). A type
 * problem the dashboard already has isn't the draft's; a missing type checker leaves the build alone to decide.
 */
export async function checkDraft(folder: string, files: readonly DraftFile[], scratch: string): Promise<DraftCheck> {
  rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
  const draft = join(scratch, 'draft');
  const current = join(scratch, 'current');
  try {
    lay(folder, draft, files);
    const sources = readSources(draft, esbuildCompiler.id);
    const built = await buildDashboard(draft);
    const checker = findTypeChecker();
    let fresh: BuildProblem[] = [];
    if (checker && built.ok) {
      lay(folder, current, []);
      const before = new Set((await typeCheckDashboard(current, join(scratch, 'check-current'), { checker })).problems.map(problemKey));
      fresh = (await typeCheckDashboard(draft, join(scratch, 'check-draft'), { checker })).problems.filter((problem) => !before.has(problemKey(problem)));
    }
    return { problems: [...built.problems, ...shown(fresh)], script: built.ok ? built.script : null, hash: sources?.hash ?? null };
  } finally {
    rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
  }
}

/**
 * The draft's files moved onto the dashboard as it is now. A file nobody else changed stays; one the dashboard now
 * holds exactly as drafted drops out; one both changed is merged three ways (`git merge-file`). An add on both sides,
 * a change against a delete, or a conflicting merge is a clash.
 */
export async function rebaseFiles(dataDir: string, folder: string, files: readonly DraftFile[], scratch: string): Promise<{ files: DraftFile[]; clashes: string[] }> {
  const rebased: DraftFile[] = [];
  const clashes: string[] = [];
  for (const file of files) {
    const current = fileBytes(folder, file.path);
    if (same(current, file.base)) {
      rebased.push(file);
      continue;
    }
    if (same(current, file.after)) continue;
    if (file.base === null || file.after === null || current === null) {
      clashes.push(file.path);
      continue;
    }
    // A merge git can't make (a binary file changed on both sides) is a clash too.
    const result = await mergeFileText(dataDir, scratch, { ours: current, base: file.base, theirs: file.after }).catch(() => null);
    if (!result || result.conflicts > 0) clashes.push(file.path);
    else if (!result.merged.equals(current)) rebased.push({ path: file.path, change: 'modified', base: current, after: result.merged });
  }
  return { files: rebased, clashes };
}
