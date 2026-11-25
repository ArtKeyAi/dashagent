import type { ReviewMerge } from '@dashagent/types';

/**
 * The merge plan for "Update from source" (M4: three-way merge). Pure: from three maps of path → content hash
 * (base = the last import's files, ours = the folder now, theirs = the new build), each path gets an action.
 * Generated files (each agent's native files, `CLAUDE.md`) are left out: they are regenerated, never merged.
 */

export type MergeAction =
  /** Same everywhere, or only ours changed it. Nothing to do. */
  | 'unchanged'
  /** Only the source changed it: take the new build's file. */
  | 'takeTheirs'
  /** Only we changed it (or added or removed it): keep the folder's version. */
  | 'keepOurs'
  /** Both changed it differently: a line merge (`git merge-file`); where lines clash, ours stay. */
  | 'merge'
  /** New in the source: add it. */
  | 'added'
  /** The source removed it and we didn't touch it: remove it. */
  | 'removed'
  /** One side removed it and the other changed it: keep ours, and list a clash. */
  | 'clash';

export interface MergeStep {
  path: string;
  action: MergeAction;
}

export type FileMap = Readonly<Record<string, string>>;

export function planMerge(base: FileMap, ours: FileMap, theirs: FileMap, isGenerated: (path: string) => boolean): MergeStep[] {
  const paths = [...new Set([...Object.keys(base), ...Object.keys(ours), ...Object.keys(theirs)])].filter((path) => !isGenerated(path)).sort();
  return paths.map((path) => ({ path, action: actionFor(base[path], ours[path], theirs[path]) }));
}

function actionFor(base: string | undefined, ours: string | undefined, theirs: string | undefined): MergeAction {
  if (ours === theirs) return 'unchanged';
  if (base === undefined) {
    if (ours === undefined) return 'added';
    if (theirs === undefined) return 'keepOurs';
    return 'merge';
  }
  if (ours === base) return theirs === undefined ? 'removed' : 'takeTheirs';
  if (theirs === base) return 'keepOurs';
  if (ours === undefined || theirs === undefined) return 'clash';
  return 'merge';
}

/**
 * The review's view of a plan. `clashes` are the delete/modify clashes plus the merged files where `git merge-file`
 * reported conflicting lines (the orchestrator passes those in).
 */
export function mergeSummary(plan: MergeStep[], conflicted: string[] = []): ReviewMerge {
  const of = (action: MergeAction) => plan.filter((step) => step.action === action).map((step) => step.path);
  return {
    updated: [...of('takeTheirs'), ...of('merge').filter((path) => !conflicted.includes(path))],
    added: of('added'),
    removed: of('removed'),
    clashes: [...of('clash'), ...conflicted].sort(),
  };
}
